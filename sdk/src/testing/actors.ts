// Twelve providers, each in the shapes its documentation gives: its API and its webhooks. Practice, not proof: only a
// provider's own sandbox shows that a connector works.
import { createCipheriv, createHmac } from 'node:crypto';
import { fromDecimal, toDecimal } from '../money.ts';
import type { DeclineReason, Operation } from '../types.ts';
import { compact, obj, str, type Json } from '../util.ts';
import { refusals } from './cards.ts';

/** `reserved`: the money is held for a capture. `left`: given up. */
export type State = 'open' | 'pending' | 'paid' | 'reserved' | 'declined' | 'left' | 'expired' | 'voided';

export interface Back { id: string; amount: number; key?: string | undefined; at: number; done: boolean }
export interface Sale {
  id: string; actor: string; state: State; amount: number; currency: string; reference: string; back: string; cancel?: string | undefined; notify?: string | undefined;
  key: string; body: Json; captured: number; refunds: Back[]; at: number; paidAt?: number;
  /** Asked only to reserve the money. */
  hold?: boolean; locale?: string | undefined;
  /** The one method the shop asked for, when the provider's page can be limited to it. */
  only?: string | undefined;
  method?: string; brand?: string; last4?: string; reason?: DeclineReason;
}
export interface Call { path: string; method: string; json: Json; form: Record<string, string>; query: URLSearchParams; key: string; repeat: string | undefined }
export interface Answer { status?: number; json: unknown }
/** What a provider tells the shop about. */
export type News = { about: 'payment' | 'captured' | 'voided' } | { about: 'refund'; refund: Back };
export interface Notice { body: string; headers: Record<string, string>; query?: string }

export interface Book {
  open(sale: Pick<Sale, 'amount' | 'currency' | 'reference' | 'back'> & Partial<Sale>, id: string): Sale;
  find(id: string | undefined): Sale | undefined;
  byReference(reference: string | undefined): Sale | undefined;
  refund(id: string | undefined): { sale: Sale; refund: Back } | undefined;
  /** Another id for the same payment. */
  alias(id: string, sale: Sale): void;
  page(sale: Sale): string;
  hex(bytes: number): string;
  uuid(): string;
  now(): number;
  tell(sale: Sale, news: News): void;
  /** A refund that is accepted now and finished a little later. */
  finish(sale: Sale, refund: Back): void;
}

export interface Actor {
  name: string;
  hosts: readonly (string | RegExp)[];
  /** What its page offers, besides cards. */
  offers: readonly string[];
  /** Paths that take no key. Everywhere else a call without one is answered with 401. */
  free?: RegExp;
  operation(call: Call): Operation | 'signIn' | undefined;
  handle(call: Call, book: Book): Answer | undefined;
  notice?(sale: Sale, news: News, secret: string, book: Book): Notice | Notice[] | undefined;
  /** Its webhooks are signed with a secret of their own, not with the API key. */
  secret?: true;
  /** Pay-later providers reserve, and wait for the capture. */
  reserves?: true;
  /** The customer's browser comes back with a POST. */
  posts?: true;
}

const decimal = (sale: Sale, minor = sale.amount) => toDecimal(minor, sale.currency);
export const refunded = (sale: Sale) => sale.refunds.reduce((sum, { amount }) => sum + amount, 0);
const taken = (sale: Sale) => sale.captured || sale.amount;
const missing = (body: Json, ...fields: string[]) => fields.filter((field) => field.split('.').reduce<unknown>((value, name) => obj(value)[name], body) === undefined);
const no = (status: number, json: unknown): Answer => ({ status, json });
const refusal = (sale: Sale) => refusals[sale.reason ?? 'insufficient_funds'];
const sign = (algorithm: 'sha256' | 'sha512', key: string, text: string, as: 'hex' | 'base64' | 'base64url' = 'hex') => createHmac(algorithm, key).update(text).digest(as);
const minorOf = (value: unknown, currency: unknown) => fromDecimal(value, str(currency)) ?? 0;

/** Undefined when the money may go back, or why not. */
function giveBack(sale: Sale, amount: number, id: string, book: Book, key?: string, later = false): string | undefined {
  if (sale.state !== 'paid') return 'The payment has not been paid';
  if (!(amount > 0) || refunded(sale) + amount > taken(sale)) return 'The amount is more than what is left';
  const refund: Back = { id, amount, key, at: book.now(), done: !later };
  sale.refunds.push(refund);
  if (later) book.finish(sale, refund);
  else book.tell(sale, { about: 'refund', refund });
  return undefined;
}
/** Undefined when the reserved money was taken, or why not. */
function take(sale: Sale, amount: number, book: Book): string | undefined {
  if (sale.state !== 'reserved') return 'payment is not authorized';
  if (!(amount > 0) || amount > sale.amount) return 'The amount is more than was authorized';
  sale.captured = amount; sale.state = 'paid'; sale.paidAt = book.now();
  book.tell(sale, { about: 'captured' });
  return undefined;
}
function release(sale: Sale, book: Book): string | undefined {
  if (sale.state !== 'reserved' && !(sale.state === 'paid' && refunded(sale) === 0)) return 'The payment cannot be voided';
  sale.state = 'voided';
  book.tell(sale, { about: 'voided' });
  return undefined;
}

// ── Moyasar ──
const moyasarStatus = (sale: Sale) => ({ paid: refunded(sale) > 0 ? 'refunded' : sale.hold ? 'captured' : 'paid', declined: 'failed', open: 'initiated', left: 'initiated', pending: 'initiated', expired: 'expired', reserved: 'authorized', voided: 'voided' })[sale.state];
const moyasarPayment = (sale: Sale): Json => ({ id: sale.body['given_id'] ?? `pay-${sale.id}`, status: moyasarStatus(sale), amount: sale.amount, currency: sale.currency, refunded: refunded(sale), captured: sale.hold ? sale.captured : 0, source: { type: 'creditcard', company: sale.brand ?? 'mada', message: sale.state === 'declined' ? refusal(sale).words.toUpperCase() : 'APPROVED', ...(sale.state === 'declined' ? { response_code: refusal(sale).iso } : {}) }, metadata: sale.body['metadata'], invoice_id: sale.body['given_id'] ? null : sale.id });
function moyasarInvoice(sale: Sale, book: Book): Json {
  const status = moyasarStatus(sale);
  return { id: sale.id, status: status === 'voided' ? 'voided' : status, amount: sale.amount, currency: sale.currency, description: sale.body['description'], url: book.page(sale), metadata: sale.body['metadata'], payments: ['paid', 'declined', 'reserved', 'voided'].includes(sale.state) ? [moyasarPayment(sale)] : [] };
}

// ── Tap ──
const tapStatus: Record<State, string> = { open: 'INITIATED', pending: 'IN_PROGRESS', paid: 'CAPTURED', declined: 'DECLINED', left: 'ABANDONED', expired: 'TIMEDOUT', reserved: 'AUTHORIZED', voided: 'VOID' };
function tapCharge(sale: Sale, book?: Book, ref = sale.id): Json {
  const keep = sale.body['save_card'] === true && sale.state === 'paid';
  const tail = sale.id.slice(-6);
  return {
    id: ref, object: ref.startsWith('auth_') ? 'authorize' : 'charge', live_mode: false, amount: Number(decimal(sale, taken(sale))), currency: sale.currency, status: tapStatus[sale.state], customer_initiated: sale.body['customer_initiated'] ?? true,
    reference: { ...obj(sale.body['reference']), gateway: `gw_${tail}`, payment: `py_${tail}` }, response: sale.state === 'declined' ? { code: sale.reason && sale.reason !== 'insufficient_funds' ? refusal(sale).iso : '507', message: refusal(sale).words } : { code: '000', message: 'Captured' },
    transaction: { created: String(sale.at), ...(book && sale.state === 'open' ? { url: book.page(sale) } : {}) }, customer: { ...obj(sale.body['customer']), ...(keep || sale.hold ? { id: `cus_TS${tail}` } : {}) }, source: { id: 'src_all' }, redirect: sale.body['redirect'],
    ...(keep ? { card: { id: `card_${tail}`, brand: (sale.brand ?? 'visa').toUpperCase(), last_four: sale.last4 ?? '0100' }, payment_agreement: { id: `payment_agreement_${tail}`, contract: { id: `card_${tail}` } } } : {}),
  };
}

// ── PayTabs, and ClickPay on the same platform ──
function pt2(sale: Sale, book?: Book, ref = sale.id): Json {
  const code = ({ open: undefined, pending: 'P', paid: 'A', declined: 'D', left: 'X', expired: 'X', reserved: 'A', voided: 'V' } as const)[sale.state];
  const type = sale.hold ? (ref !== sale.id ? 'Capture' : sale.state === 'paid' ? 'Sale' : 'Auth') : 'Sale';
  const said = sale.state === 'declined' ? { response_code: sale.reason && sale.reason !== 'insufficient_funds' ? refusal(sale).iso : '316', response_message: refusal(sale).words } : code === 'A' ? { response_code: 'G85347', response_message: 'Authorised' } : code === 'P' ? { response_code: 'P', response_message: 'Pending' } : { response_code: '0', response_message: 'Cancelled' };
  return compact({
    tran_ref: ref, tran_type: type, cart_id: sale.reference, cart_description: sale.body['cart_description'], cart_currency: sale.currency, cart_amount: decimal(sale), tran_currency: sale.currency, tran_total: decimal(sale, taken(sale)),
    payment_result: code && { response_status: code, ...said, transaction_time: new Date(sale.at).toISOString() },
    payment_info: code && { payment_method: sale.brand ?? 'mada', card_scheme: sale.brand ?? 'mada', payment_description: `4000 00## #### ${sale.last4 ?? '0100'}` },
    token: sale.body['tokenise'] && sale.state === 'paid' ? `2C465${sale.id.slice(-10)}` : undefined, redirect_url: sale.state === 'open' && book ? book.page(sale) : undefined,
  }) as Json;
}
const pt2Actor = (name: string, hosts: string[], offers: string[]): Actor => ({
  name, hosts, offers, posts: true,
  operation({ path, json }) {
    if (path === '/payment/query') return str(json['tran_ref'])?.startsWith('TSR') ? 'retrieveRefund' : 'retrieve';
    if (path !== '/payment/request') return undefined;
    if (str(json['tran_class']) === 'recurring') return 'chargeSavedCard';
    return ({ refund: 'refund', capture: 'capture', void: 'void' } as const)[str(json['tran_type'])?.toLowerCase() as 'void'] ?? 'create';
  },
  handle({ path, json, key }, book) {
    if (missing(json, 'profile_id').length) return no(400, { code: 1, message: 'Invalid profile ID' });
    const ref = str(json['tran_ref']);
    const id = () => `TST${book.hex(6).toUpperCase()}`;
    if (path === '/payment/query') {
      const back = book.refund(ref);
      if (back) return { json: { tran_ref: ref, previous_tran_ref: back.sale.id, tran_type: 'Refund', cart_id: back.sale.reference, cart_currency: back.sale.currency, cart_amount: decimal(back.sale, back.refund.amount), payment_result: { response_status: 'A', response_message: 'Authorised' } } };
      const sale = book.find(ref);
      return sale ? { json: pt2(sale, book, ref) } : no(404, { code: 2, message: 'Transaction not found' });
    }
    if (path !== '/payment/request') return undefined;
    const currency = str(json['cart_currency']) ?? '';
    const amount = minorOf(json['cart_amount'], currency);
    const type = str(json['tran_type'])?.toLowerCase();
    if (type === 'refund' || type === 'capture' || type === 'void') {
      const sale = book.find(ref);
      const made = type === 'refund' ? `TSR${book.hex(6).toUpperCase()}` : id();
      const problem = !sale ? 'Transaction not found' : type === 'refund' ? giveBack(sale, amount, made, book) : type === 'capture' ? take(sale, amount, book) : release(sale, book);
      if (!problem && type === 'capture') book.alias(made, sale!);
      return { json: { tran_ref: made, previous_tran_ref: ref, tran_type: type[0]!.toUpperCase() + type.slice(1), cart_id: json['cart_id'], cart_currency: currency, cart_amount: json['cart_amount'], payment_result: { response_status: problem ? 'E' : 'A', response_message: problem ?? 'Authorised' } } };
    }
    const lacking = missing(json, 'cart_id', 'cart_description', 'cart_amount', 'cart_currency', 'tran_class');
    if (lacking.length) return no(400, { code: 4, message: `Missing: ${lacking.join(', ')}` });
    const recurring = str(json['tran_class']) === 'recurring';
    if (recurring && !str(json['token'])?.startsWith('2C465')) return no(400, { code: 5, message: 'Invalid token' });
    const sale = book.open({ amount, currency, reference: str(json['cart_id'])!, back: str(json['return']) ?? '', notify: str(json['callback']), key, body: json, hold: type === 'auth', locale: str(json['paypage_lang']), only: str((json['payment_methods'] as string[] | undefined)?.[0]) }, id());
    if (recurring) { sale.state = 'paid'; sale.paidAt = book.now(); }
    return { json: pt2(sale, book) };
  },
  notice(sale, { about }) {
    if (about !== 'payment') return undefined;
    const body = JSON.stringify(pt2(sale));
    return { body, headers: { signature: sign('sha256', sale.key, body) } };
  },
});

// ── Paylink ──
const paylinkInvoice = (sale: Sale, book: Book): Json => ({ gatewayOrderRequest: sale.body, amount: Number(decimal(sale)), transactionNo: sale.id, orderStatus: { open: 'Pending', pending: 'Pending', paid: 'Paid', declined: 'Pending', left: 'Canceled', expired: 'Canceled', reserved: 'Pending', voided: 'Canceled' }[sale.state], paymentErrors: sale.state === 'declined' ? [{ errorCode: refusal(sale).iso, errorTitle: refusal(sale).words }] : null, url: book.page(sale), success: true, paymentReceipt: sale.state === 'paid' ? { receiptUrl: `${book.page(sale)}/receipt` } : null });

// ── Tabby ──
const tabbyPayment = (sale: Sale): Json => ({ id: sale.id, status: { open: 'CREATED', pending: 'CREATED', paid: 'CLOSED', voided: 'CLOSED', reserved: 'AUTHORIZED', declined: 'REJECTED', left: 'EXPIRED', expired: 'EXPIRED' }[sale.state], amount: decimal(sale), currency: sale.currency, order: obj(sale.body['payment'])['order'], captures: sale.captured > 0 ? [{ id: `cap-${sale.id}`, amount: decimal(sale, sale.captured) }] : [], refunds: sale.refunds.map(({ id, amount, key }) => ({ id, amount: decimal(sale, amount), reference_id: key })) });

// ── HyperPay, on ACI's platform ──
const oppwaResult = (code: string, description: string) => ({ code, description });
const OPPWA_OK = oppwaResult('000.100.110', "Request successfully processed in 'Merchant in Integrator Test Mode'");
const oppwaId = (sale: Sale) => `8ac7a4a0${sale.id.slice(0, 24)}`;
function oppwaPayment(sale: Sale): Json {
  const result = sale.state === 'declined' ? oppwaResult(refusal(sale).oppwa, refusal(sale).oppwaWords) : sale.state === 'open' || sale.state === 'left' ? oppwaResult('000.200.000', 'transaction pending') : sale.state === 'pending' ? oppwaResult('800.400.500', 'Waiting for confirmation of non-instant payment. Denied for now.') : sale.state === 'expired' ? oppwaResult('200.300.404', 'invalid or missing parameter - (opp) No payment session found for the requested id') : OPPWA_OK;
  return compact({ id: oppwaId(sale), paymentType: sale.state === 'voided' ? 'RV' : sale.hold && sale.state === 'reserved' ? 'PA' : 'DB', paymentBrand: sale.only === 'mada' ? 'MADA' : (sale.brand ?? 'visa').toUpperCase(), amount: decimal(sale, taken(sale)), currency: sale.currency, merchantTransactionId: sale.reference, result, card: { bin: '400000', last4Digits: sale.last4 ?? '0100' }, timestamp: new Date(sale.at).toISOString(), ndc: sale.id });
}

// ── Checkout.com ──
const ckoStatus: Record<State, string> = { open: 'Pending', pending: 'Pending', paid: 'Captured', reserved: 'Authorized', declined: 'Declined', left: 'Canceled', expired: 'Expired', voided: 'Voided' };
function ckoPayment(sale: Sale): Json {
  const back = refunded(sale);
  return { id: `pay_${sale.id.slice(4)}`, status: sale.state === 'paid' && back > 0 ? (back >= taken(sale) ? 'Refunded' : 'Partially Refunded') : ckoStatus[sale.state], amount: sale.amount, currency: sale.currency, reference: sale.reference, approved: !['declined', 'open'].includes(sale.state), response_code: sale.state === 'declined' ? `200${refusal(sale).iso}` : '10000', response_summary: sale.state === 'declined' ? refusal(sale).words : 'Approved', balances: { total_authorized: sale.amount, total_captured: sale.state === 'paid' ? taken(sale) : 0, total_refunded: back }, source: { type: 'card', scheme: sale.brand ?? 'visa', last4: sale.last4 ?? '0100' } };
}

// ── MyFatoorah ──
const mfInvoice: Record<State, string> = { open: 'Pending', pending: 'Pending', paid: 'Paid', reserved: 'Pending', declined: 'Failed', left: 'Canceled', expired: 'Expired', voided: 'Canceled' };
const mf = (Data: unknown): Answer => ({ json: { IsSuccess: true, Message: '', ValidationErrors: null, Data } });
const mfNo = (Message: string, status = 400): Answer => no(status, { IsSuccess: false, Message, ValidationErrors: null, Data: null });

// ── Paymob ──
function paymobTransaction(sale: Sale, refund?: Back): Json {
  const base = { currency: sale.currency, created_at: new Date(sale.at).toISOString().slice(0, 23), error_occured: false, integration_id: 1, is_3d_secure: true, is_auth: sale.hold === true, is_capture: false, is_standalone_payment: true, owner: 1, source_data: { pan: sale.last4 ?? '0100', type: 'card', sub_type: sale.brand ?? 'Visa' }, order: { id: Number(sale.id) + 1, merchant_order_id: sale.reference } };
  if (refund) return { ...base, id: Number(refund.id), amount_cents: refund.amount, success: true, pending: false, is_refunded: false, is_voided: false, is_refund: true, has_parent_transaction: true, parent_transaction: Number(sale.id), data: { message: 'Approved' } };
  const back = refunded(sale);
  return { ...base, id: Number(sale.id), amount_cents: sale.amount, refunded_amount_cents: back, success: ['paid', 'reserved', 'voided'].includes(sale.state), pending: sale.state === 'pending', is_captured: sale.captured > 0, is_refunded: back > 0, is_voided: sale.state === 'voided', has_parent_transaction: false, data: { message: sale.state === 'declined' ? refusal(sale).words : 'Approved' } };
}
const PAYMOB_SIGNED = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];

// ── Thawani ──
const thawaniSession = (sale: Sale): Json => ({ session_id: sale.id, client_reference_id: sale.reference, invoice: `${sale.id.slice(-12)}`, total_amount: sale.amount, currency: 'OMR', payment_status: sale.state === 'paid' ? 'paid' : sale.state === 'left' || sale.state === 'expired' ? 'cancelled' : 'unpaid', mode: 'payment', metadata: sale.body['metadata'] });
const thawani = (data: unknown): Answer => ({ json: { success: true, code: 2004, description: 'Session generated successfully', data } });
const thawaniRefund = ({ sale, refund }: { sale: Sale; refund: Back }) => thawani({ refund_id: refund.id, payment_id: `pay_${sale.id.slice(-12)}`, amount: refund.amount, status: 'successful' });

// ── Tamara ──
function tamaraOrder(sale: Sale): Json {
  const money = (minor: number) => ({ amount: Number(decimal(sale, minor)), currency: sale.currency });
  const back = refunded(sale);
  const status = { open: 'new', pending: 'new', reserved: sale.body['authorised'] ? 'authorised' : 'approved', paid: back > 0 ? (back >= taken(sale) ? 'fully_refunded' : 'partially_refunded') : taken(sale) < sale.amount ? 'partially_captured' : 'fully_captured', declined: 'declined', left: 'canceled', voided: 'canceled', expired: 'expired' }[sale.state];
  return { order_id: sale.id, order_reference_id: sale.reference, status, total_amount: money(sale.amount), captured_amount: money(sale.state === 'paid' ? taken(sale) : 0), refunded_amount: money(back), canceled_amount: money(sale.state === 'voided' ? sale.amount : 0) };
}

export const ACTORS: Readonly<Record<string, Actor>> = {
  moyasar: {
    name: 'Moyasar', hosts: ['api.moyasar.com'], offers: ['mada', 'apple_pay', 'stc_pay'], secret: true,
    operation({ path, method }) {
      const [, , kind, id, action] = path.split('/');
      if (kind !== 'invoices' && kind !== 'payments') return undefined;
      if (!id) return method === 'POST' ? (kind === 'invoices' ? 'create' : 'chargeSavedCard') : undefined;
      return action ? action as 'refund' : 'retrieve';
    },
    handle({ path, method, json, key }, book) {
      const [, , kind, id = '', action] = path.split('/');
      const wrong = (message: string) => no(400, { type: 'invalid_request_error', message });
      if (method === 'POST' && !id && (kind === 'invoices' || kind === 'payments')) {
        const lacking = missing(json, 'amount', 'currency', 'description');
        if (lacking.length || !Number.isInteger(json['amount'])) return wrong(`Validation failed: ${lacking.join(', ') || 'amount'}`);
        const details = { amount: json['amount'], currency: json['currency'], reference: str(obj(json['metadata'])['reference']) ?? '', back: str(json['success_url']) ?? '', cancel: str(json['back_url']), key, body: json };
        if (kind === 'invoices') return no(201, moyasarInvoice(book.open(details, book.uuid()), book));
        if (!str(obj(json['source'])['token'])) return wrong('Validation failed: source.token');
        const charged = book.open({ ...details, state: 'paid', paidAt: book.now() }, str(json['given_id']) ?? book.uuid());
        return no(201, moyasarPayment(charged));
      }
      const sale = book.find(kind === 'payments' ? id.replace(/^pay-/, '') : id);
      if (!sale) return no(404, { type: 'record_not_found', message: 'Object not found' });
      if (kind === 'invoices') return { json: moyasarInvoice(sale, book) };
      const problem = action === 'refund' ? giveBack(sale, Number(json['amount'] ?? taken(sale) - refunded(sale)), book.uuid(), book) : action === 'capture' ? take(sale, Number(json['amount'] ?? sale.amount), book) : action === 'void' ? release(sale, book) : undefined;
      if (problem) return wrong(problem);
      return action && !['refund', 'capture', 'void'].includes(action) ? undefined : { json: moyasarPayment(sale) };
    },
    notice(sale, { about }, secret, book) {
      const type = about === 'refund' ? 'payment_refunded' : about === 'captured' ? 'payment_captured' : about === 'voided' ? 'payment_voided' : sale.state === 'paid' ? 'payment_paid' : sale.state === 'reserved' ? 'payment_authorized' : sale.state === 'declined' ? 'payment_failed' : undefined;
      return type ? { body: JSON.stringify({ id: book.uuid(), type, created_at: new Date(book.now()).toISOString(), secret_token: secret, live: false, data: { id: `pay-${sale.id}`, status: moyasarStatus(sale), amount: sale.amount, currency: sale.currency, invoice_id: sale.id, metadata: sale.body['metadata'] } }), headers: {} } : undefined;
    },
  },
  tap: {
    name: 'Tap', hosts: ['api.tap.company'], offers: ['mada', 'knet', 'benefit', 'apple_pay'],
    operation({ path, method, json }) {
      const [, , kind, id, action] = path.split('/');
      if (kind === 'tokens') return 'chargeSavedCard';
      if (kind === 'refunds') return method === 'POST' ? 'refund' : 'retrieveRefund';
      if (kind !== 'charges' && kind !== 'authorize') return undefined;
      if (method !== 'POST') return 'retrieve';
      const source = str(obj(json['source'])['id']) ?? '';
      return action === 'void' ? 'void' : id ? undefined : source.startsWith('auth_') ? 'capture' : json['customer_initiated'] === false ? 'chargeSavedCard' : 'create';
    },
    handle({ path, method, json, key }, book) {
      const [, , kind, id = '', action] = path.split('/');
      const wrong = (code: string, description: string, status = 400) => no(status, { errors: [{ code, description }] });
      if (kind === 'tokens') return str(obj(json['saved_card'])['card_id']) ? { json: { id: `tok_${book.hex(8)}`, object: 'token' } } : wrong('1100', 'Missing: saved_card.card_id');
      if (kind === 'refunds') {
        const show = (sale: Sale, refund: Back) => ({ json: { id: refund.id, object: 'refund', status: 'REFUNDED', amount: Number(decimal(sale, refund.amount)), currency: sale.currency, charge_id: sale.id } });
        if (method !== 'POST') { const found = book.refund(id); return found ? show(found.sale, found.refund) : wrong('1143', 'Refund id is not found', 404); }
        const sale = book.find(str(json['charge_id']));
        const refundId = `re_TS${book.hex(6)}`;
        const problem = sale ? giveBack(sale, minorOf(json['amount'], sale.currency), refundId, book) : 'Charge not found';
        return problem ? wrong('1108', problem) : show(sale!, sale!.refunds.at(-1)!);
      }
      if (kind !== 'charges' && kind !== 'authorize') return undefined;
      if (method !== 'POST') { const sale = book.find(id); return sale ? { json: tapCharge(sale, book, id) } : wrong('1143', 'Charge id is not found', 404); }
      if (action === 'void') { const sale = book.find(id); const problem = sale ? release(sale, book) : 'Authorize id is not found'; return problem ? wrong('1108', problem) : { json: tapCharge(sale!) }; }
      const source = str(obj(json['source'])['id']) ?? '';
      const direct = source.startsWith('auth_') || json['customer_initiated'] === false;
      const lacking = missing(json, 'amount', 'currency', ...(direct ? [] : ['customer.first_name']), 'source.id', 'redirect.url');
      if (lacking.length && !(direct && lacking.join() === 'redirect.url')) return wrong('1100', `Missing: ${lacking.join(', ')}`);
      const amount = minorOf(json['amount'], json['currency']);
      const details = { amount, currency: json['currency'] as string, reference: str(obj(json['reference'])['order']) ?? '', back: str(obj(json['redirect'])['url']) ?? '', notify: str(obj(json['post'])['url']), key, body: json };
      const charge = `chg_TS${book.hex(8)}`;
      if (source.startsWith('auth_')) {
        const held = book.find(source);
        const problem = held ? take(held, amount, book) : 'Authorize id is not found';
        if (problem) return wrong('1108', problem);
        book.alias(charge, held!);
        return { json: tapCharge(held!, book, charge) };
      }
      if (direct) return { json: tapCharge(book.open({ ...details, state: 'paid', paidAt: book.now() }, charge)) };
      const only = { 'src_sa.mada': 'mada', 'src_kw.knet': 'knet', src_card: 'card' }[source];
      return { json: tapCharge(book.open({ ...details, hold: kind === 'authorize', only }, kind === 'authorize' ? `auth_TS${book.hex(8)}` : charge), book) };
    },
    notice(sale, { about }) {
      if (about !== 'payment') return undefined;
      const charge = tapCharge(sale);
      const { gateway, payment } = charge['reference'] as Record<string, string>;
      const text = `x_id${sale.id}x_amount${decimal(sale)}x_currency${sale.currency}x_gateway_reference${gateway}x_payment_reference${payment}x_status${charge['status']}x_created${sale.at}`;
      return { body: JSON.stringify(charge), headers: { hashstring: sign('sha256', sale.key, text) } };
    },
  },
  paytabs: pt2Actor('PayTabs', ['secure.paytabs.sa', 'secure.paytabs.com', 'secure-egypt.paytabs.com', 'secure-oman.paytabs.com', 'secure-jordan.paytabs.com', 'secure-kuwait.paytabs.com', 'secure-iraq.paytabs.com', 'secure-morocco.paytabs.com', 'secure-doha.paytabs.com', 'secure-global.paytabs.com'], ['mada', 'knet', 'omannet', 'meeza', 'apple_pay', 'stc_pay']),
  clickpay: pt2Actor('ClickPay', ['secure.clickpay.com.sa'], ['mada', 'apple_pay']),
  paylink: {
    name: 'Paylink', hosts: ['restpilot.paylink.sa'], offers: ['mada', 'stc_pay', 'urpay', 'tabby', 'tamara'], secret: true, free: /^\/api\/auth$/,
    operation: ({ path }) => (path === '/api/auth' ? 'signIn' : path === '/api/addInvoice' ? 'create' : path === '/api/cancelInvoice' ? 'void' : path.startsWith('/api/getInvoice/') ? 'retrieve' : undefined),
    handle({ path, json, key }, book) {
      if (path === '/api/auth') return missing(json, 'apiId', 'secretKey').length ? no(401, { detail: 'Invalid credentials' }) : { json: { id_token: `token-${json['apiId']}` } };
      if (!key.startsWith('token-')) return no(401, { detail: 'Full authentication is required' });
      if (path === '/api/addInvoice') {
        const lacking = missing(json, 'orderNumber', 'amount', 'callBackUrl', 'clientName', 'clientMobile', 'products');
        if (lacking.length || Number(json['amount']) < 5) return no(400, { title: 'Bad Request', detail: lacking.length ? `Missing: ${lacking.join(', ')}` : 'The amount must be 5.00 or more' });
        return { json: paylinkInvoice(book.open({ amount: minorOf(json['amount'], 'SAR'), currency: 'SAR', reference: str(json['orderNumber'])!, back: str(json['callBackUrl'])!, cancel: str(json['cancelUrl']), key, body: json, only: { stcpay: 'stc_pay', visaMastercard: 'card' }[str((json['supportedCardBrands'] as string[] | undefined)?.[0]) ?? ''] ?? str((json['supportedCardBrands'] as string[] | undefined)?.[0]) }, `${book.now()}${Number.parseInt(book.hex(2), 16) % 90 + 10}`), book) };
      }
      const sale = book.find(path.startsWith('/api/getInvoice/') ? path.slice('/api/getInvoice/'.length) : str(json['transactionNo']));
      if (!sale) return no(404, { title: 'Not Found', detail: 'Invoice not found' });
      if (path === '/api/cancelInvoice') { if (sale.state !== 'paid') sale.state = 'left'; return { json: { success: String(sale.state === 'left') } }; }
      return { json: paylinkInvoice(sale, book) };
    },
    notice: (sale, { about }, secret) => (about === 'payment' && sale.state === 'paid' ? { body: JSON.stringify({ amount: Number(decimal(sale)), merchantEmail: 'shop@example.com', transactionNo: sale.id, merchantOrderNumber: sale.reference, orderStatus: 'Paid', apiVersion: 'v2', paymentType: sale.brand ?? 'mada' }), headers: { authorization: `Bearer ${secret}` } } : undefined),
  },
  tabby: {
    name: 'Tabby', hosts: ['api.tabby.sa', 'api.tabby.ai'], offers: ['tabby'], reserves: true, secret: true,
    operation({ path, method }) {
      if (path === '/api/v2/checkout' && method === 'POST') return 'create';
      const [, id, action] = /^\/api\/v2\/payments\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
      return id ? ({ captures: 'capture', close: 'void', refunds: 'refund' } as const)[action as 'close'] ?? 'retrieve' : undefined;
    },
    handle({ path, method, json, key }, book) {
      if (path === '/api/v2/checkout' && method === 'POST') {
        const payment = obj(json['payment']);
        const lacking = missing(json, 'merchant_code', 'merchant_urls.success', 'payment.amount', 'payment.currency', 'payment.buyer.phone', 'payment.buyer.email', 'payment.order.items', 'payment.shipping_address.city');
        if (lacking.length) return no(400, { status: 'error', errorType: 'bad_data', error: `Missing: ${lacking.join(', ')}` });
        const amount = minorOf(payment['amount'], payment['currency']);
        if (amount > 5_000_00) return { json: { status: 'rejected', configuration: { products: { installments: { rejection_reason: 'order_amount_too_high' } } } } };
        const urls = obj(json['merchant_urls']);
        const sale = book.open({ amount, currency: payment['currency'], reference: str(obj(payment['order'])['reference_id'])!, back: str(urls['success'])!, cancel: str(urls['cancel']), key, body: json, locale: str(json['lang']) }, book.uuid());
        return { json: { status: 'created', payment: { id: sale.id, status: 'CREATED' }, configuration: { available_products: { installments: [{ web_url: book.page(sale) }] } } } };
      }
      const [, id, action] = /^\/api\/v2\/payments\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
      const sale = book.find(id);
      if (!sale) return no(404, { status: 'error', errorType: 'not_found', error: 'payment not found' });
      const amount = minorOf(json['amount'], sale.currency);
      let problem: string | undefined;
      if (action === 'captures') problem = take(sale, amount, book);
      if (action === 'close' && sale.state === 'reserved') problem = release(sale, book);
      if (action === 'refunds') problem = giveBack(sale, amount, book.uuid(), book, str(json['reference_id']));
      return problem ? no(400, { status: 'error', errorType: 'bad_data', error: problem }) : { json: tabbyPayment(sale) };
    },
    notice(sale, _news, secret) { const payment = tabbyPayment(sale); return { body: JSON.stringify({ ...payment, status: String(payment['status']).toLowerCase() }), headers: { 'x-auth-key': secret } }; },
  },
  hyperpay: {
    name: 'HyperPay', hosts: ['eu-test.oppwa.com'], offers: ['mada', 'apple_pay', 'stc_pay'], secret: true,
    operation({ path, method, form }) {
      if (path === '/v1/checkouts') return 'create';
      if (/^\/v1\/(checkouts\/[^/]+\/payment|payments\/[^/]+)$/.test(path)) return method !== 'POST' ? 'retrieve' : ({ CP: 'capture', RV: 'void', RF: 'refund' } as const)[form['paymentType'] as 'CP'];
      return undefined;
    },
    handle({ path, method, form, query, key }, book) {
      const wrong = (code: string, description: string, status = 400) => no(status, { result: oppwaResult(code, description) });
      if (!(form['entityId'] ?? query.get('entityId'))) return wrong('200.300.404', 'invalid or missing parameter');
      if (path === '/v1/checkouts' && method === 'POST') {
        const amount = fromDecimal(form['amount'], form['currency']);
        if (!amount) return wrong('200.300.404', 'invalid or missing parameter');
        const sale = book.open({ amount, currency: form['currency']!, reference: form['merchantTransactionId'] ?? '', back: '', key, body: form, hold: form['paymentType'] === 'PA' }, `${book.hex(16).toUpperCase()}.uat01-vm-tx01`);
        book.alias(oppwaId(sale), sale);
        return { json: { result: oppwaResult('000.200.100', 'successfully created checkout'), buildNumber: 'practice', timestamp: new Date(sale.at).toISOString(), ndc: sale.id, id: sale.id, integrity: `sha384-${book.hex(24)}` } };
      }
      const id = /^\/v1\/(?:checkouts|payments)\/([^/]+)/.exec(path)?.[1];
      const sale = book.find(id);
      if (!sale) return wrong('200.300.404', 'invalid or missing parameter - (opp) No payment session found for the requested id', 404);
      if (method !== 'POST') return { json: oppwaPayment(sale) };
      const type = form['paymentType'];
      const amount = type === 'RV' ? sale.amount : minorOf(form['amount'], sale.currency);
      const made = `8ac7a49f${book.hex(12)}`;
      const problem = type === 'CP' ? take(sale, amount, book) : type === 'RV' ? release(sale, book) : type === 'RF' ? giveBack(sale, amount, made, book) : 'unknown payment type';
      if (type === 'CP' && !problem) book.alias(made, sale);
      return problem ? wrong('700.400.200', problem) : { json: compact({ id: made, referencedId: id, paymentType: type, amount: decimal(sale, amount), currency: sale.currency, merchantTransactionId: form['merchantTransactionId'], result: OPPWA_OK }) };
    },
    notice(sale, news, secret, book) {
      if (!/^[0-9a-f]{64}$/i.test(secret)) return undefined;
      const payment = oppwaPayment(sale);
      const payload = news.about === 'refund' ? { ...payment, id: news.refund.id, referencedId: payment['id'], paymentType: 'RF', amount: decimal(sale, news.refund.amount), result: OPPWA_OK } : payment;
      const iv = Buffer.from(book.hex(12), 'hex');
      const cipher = createCipheriv('aes-256-gcm', Buffer.from(secret, 'hex'), iv);
      const body = Buffer.concat([cipher.update(Buffer.from(JSON.stringify({ type: 'PAYMENT', payload }), 'utf8')), cipher.final()]).toString('hex');
      return { body, headers: { 'content-type': 'text/plain', 'x-initialization-vector': iv.toString('hex'), 'x-authentication-tag': cipher.getAuthTag().toString('hex') } };
    },
  },
  checkout: {
    name: 'Checkout.com', hosts: [/(^|\.)api\.sandbox\.checkout\.com$/], offers: ['mada', 'knet', 'benefit', 'apple_pay', 'google_pay'], secret: true,
    operation({ path, method }) {
      if (path === '/hosted-payments') return 'create';
      const [, id, action] = /^\/(?:hosted-payments|payments)\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
      return id ? ({ captures: 'capture', voids: 'void', refunds: 'refund', actions: 'retrieveRefund' } as const)[action as 'voids'] ?? (method === 'POST' ? undefined : 'retrieve') : undefined;
    },
    handle({ path, method, json, key }, book) {
      const wrong = (code: string, status = 422) => no(status, { request_id: book.uuid(), error_type: 'request_invalid', error_codes: [code] });
      if (path === '/hosted-payments' && method === 'POST') {
        const lacking = missing(json, 'amount', 'currency', 'billing.address.country', 'success_url', 'failure_url', 'cancel_url');
        if (lacking.length) return wrong(`${lacking[0]!.replaceAll('.', '_')}_required`);
        const sale = book.open({ amount: Number(json['amount']), currency: json['currency'], reference: str(json['reference']) ?? '', back: json['success_url'], cancel: json['cancel_url'], key, body: json, hold: json['capture'] === false, locale: str(json['locale']) }, `hpp_${book.hex(13)}`);
        return no(201, { id: sale.id, reference: sale.reference, _links: { self: { href: `https://api.sandbox.checkout.com/hosted-payments/${sale.id}` }, redirect: { href: book.page(sale) } } });
      }
      const [, id = '', action] = /^\/(?:hosted-payments|payments)\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
      const sale = book.find(id.replace(/^pay_/, 'hpp_'));
      if (!sale) return no(404, {});
      if (path.startsWith('/hosted-payments/')) return { json: { id: sale.id, status: sale.state === 'expired' ? 'Expired' : ['open', 'left', 'declined'].includes(sale.state) ? 'Payment Pending' : 'Payment Received', amount: sale.amount, currency: sale.currency, reference: sale.reference, ...(['open', 'left', 'declined', 'expired'].includes(sale.state) ? {} : { payment_id: `pay_${sale.id.slice(4)}` }) } };
      if (action === 'actions') return { json: sale.refunds.map((refund) => ({ id: refund.id, type: 'Refund', amount: refund.amount, ...(refund.done ? { approved: true, response_summary: 'Approved' } : {}) })) };
      if (!action) return { json: ckoPayment(sale) };
      const made = `act_${book.hex(13)}`;
      const problem = action === 'captures' ? take(sale, Number(json['amount'] ?? sale.amount), book) : action === 'voids' ? release(sale, book) : action === 'refunds' ? giveBack(sale, Number(json['amount'] ?? taken(sale) - refunded(sale)), made, book, undefined, true) : 'unknown';
      return problem ? wrong(action === 'refunds' ? 'refund_amount_exceeds_balance' : 'action_failure') : no(202, { action_id: made, reference: json['reference'] });
    },
    notice(sale, news, secret, book) {
      const make = (type: string, more: Json = {}): Notice => {
        const { id, amount, currency, reference, response_code, response_summary } = ckoPayment(sale);
        const body = JSON.stringify({ id: `evt_${book.hex(13)}`, type, version: '1.0.0', created_on: new Date(book.now()).toISOString(), data: { id, action_id: `act_${book.hex(13)}`, amount, currency, reference, response_code, response_summary, ...more } });
        return { body, headers: { 'cko-signature': sign('sha256', secret, body) } };
      };
      if (news.about === 'refund') return make('payment_refunded', { action_id: news.refund.id, amount: news.refund.amount });
      if (news.about === 'captured') return make('payment_captured', { amount: taken(sale) });
      if (news.about === 'voided') return make('payment_voided');
      // Two events for one paid order: it is approved, and then the money is taken.
      return ({ paid: [make('payment_approved'), make('payment_captured')], reserved: make('payment_approved'), declined: make('payment_declined'), expired: make('payment_expired'), pending: make('payment_pending') } as Partial<Record<State, Notice | Notice[]>>)[sale.state];
    },
  },
  myfatoorah: {
    name: 'MyFatoorah', hosts: ['apitest.myfatoorah.com'], offers: ['knet', 'mada', 'benefit', 'apple_pay'], secret: true,
    operation: ({ path }) => ({ '/v3/payments': 'create', '/v2/GetPaymentStatus': 'retrieve', '/v2/MakeRefund': 'refund', '/v2/GetRefundStatus': 'retrieveRefund' } as const)[path as '/v3/payments'],
    handle({ path, json, key }, book) {
      if (path === '/v3/payments') {
        const order = obj(json['Order']);
        const amount = fromDecimal(order['Amount'], str(order['Currency']));
        if (!amount) return no(400, { IsSuccess: false, Message: 'Invalid data', ValidationErrors: [{ Name: 'Order.Amount', Error: 'The amount is not valid' }], Data: null });
        const urls = obj(json['IntegrationUrls']);
        const sale = book.open({ amount, currency: order['Currency'], reference: str(order['ExternalIdentifier']) ?? '', back: str(urls['Redirection']) ?? '', notify: str(urls['Webhook']), key, body: json, locale: str(json['Language'])?.toLowerCase() }, String(6_000_000 + Number.parseInt(book.hex(3), 16) % 1_000_000));
        return mf({ InvoiceId: sale.id, PaymentURL: book.page(sale), PaymentId: null, PaymentCompleted: false });
      }
      const sale = str(json['KeyType']) === 'CustomerReference' ? book.byReference(str(json['Key'])) : book.find(str(json['Key']));
      if (!sale) return mfNo('No data match the provided value', 404);
      if (path === '/v2/GetPaymentStatus') return mf({ InvoiceId: Number(sale.id), InvoiceStatus: mfInvoice[sale.state], InvoiceReference: `2026${sale.id}`, CustomerReference: sale.reference, InvoiceValue: Number(decimal(sale)), InvoiceTransactions: sale.state === 'declined' ? [{ TransactionStatus: 'Failed', Error: refusal(sale).words }] : [] });
      if (path === '/v2/MakeRefund') {
        const refundId = String(100_000 + Number.parseInt(book.hex(2), 16));
        const amount = minorOf(json['Amount'], sale.currency);
        const problem = giveBack(sale, amount, refundId, book, str(json['ExternalIdentifier']), true);
        return problem ? mfNo(problem) : mf({ Key: sale.id, RefundId: Number(refundId), RefundReference: `R${refundId}`, Amount: json['Amount'], Comment: json['Comment'] });
      }
      if (path === '/v2/GetRefundStatus') return mf({ RefundStatusResult: sale.refunds.map((refund) => ({ RefundId: Number(refund.id), RefundStatus: refund.done ? 'Refunded' : 'Pending', InvoiceId: Number(sale.id), RefundAmount: Number(decimal(sale, refund.amount)) })) });
      return undefined;
    },
    notice(sale, news, secret, book) {
      const at = new Date(book.now()).toISOString();
      if (news.about === 'refund') {
        const { refund } = news;
        const Data = { Refund: { Id: refund.id, Status: 'REFUNDED' }, Amount: { ValueInBaseCurrency: decimal(sale, refund.amount), BaseCurrency: sale.currency }, ReferencedInvoice: { Id: sale.id } };
        const text = `Refund.Id=${refund.id},Refund.Status=REFUNDED,Amount.ValueInBaseCurrency=${decimal(sale, refund.amount)},ReferencedInvoice.Id=${sale.id}`;
        return { body: JSON.stringify({ Event: { Code: 2, Name: 'REFUND_STATUS_CHANGED', CreationDate: at, Reference: `WH-${book.hex(4)}` }, Data }), headers: { 'myfatoorah-signature': sign('sha256', secret, text, 'base64') } };
      }
      if (news.about !== 'payment') return undefined;
      const [status, transaction, paymentId] = [mfInvoice[sale.state].toUpperCase(), sale.state === 'paid' ? 'SUCCESS' : 'FAILED', `0708${sale.id}`];
      const Data = { Invoice: { Id: sale.id, Status: status, Reference: `2026${sale.id}`, ExternalIdentifier: sale.reference }, Transaction: { Status: transaction, PaymentId: paymentId }, Amount: { ValueInBaseCurrency: decimal(sale), BaseCurrency: sale.currency } };
      const text = `Invoice.Id=${sale.id},Invoice.Status=${status},Transaction.Status=${transaction},Transaction.PaymentId=${paymentId},Invoice.ExternalIdentifier=${sale.reference}`;
      return { body: JSON.stringify({ Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED', CreationDate: at, Reference: `WH-${book.hex(4)}` }, Data }), headers: { 'myfatoorah-signature': sign('sha256', secret, text, 'base64') } };
    },
  },
  paymob: {
    name: 'Paymob', hosts: ['accept.paymob.com', 'ksa.paymob.com', 'uae.paymob.com'], offers: ['mada', 'meeza', 'wallet', 'apple_pay'], secret: true, free: /^\/api\/(auth\/tokens|ecommerce\/orders\/transaction_inquiry)$/,
    operation({ path }) {
      if (path === '/v1/intention/') return 'create';
      if (path === '/api/auth/tokens') return 'signIn';
      return path.endsWith('/transaction_inquiry') || path.startsWith('/api/acceptance/transactions/') ? 'retrieve' : ({ '/api/acceptance/capture': 'capture', '/api/acceptance/void_refund/void': 'void', '/api/acceptance/void_refund/refund': 'refund' } as const)[path as '/api/acceptance/capture'];
    },
    handle({ path, json, key }, book) {
      const number = () => String(200_000_000 + Number.parseInt(book.hex(4), 16) % 700_000_000);
      if (path === '/api/auth/tokens') return str(json['api_key']) ? no(201, { token: `practice-${json['api_key']}` }) : no(403, { detail: 'incorrect credentials' });
      if (path === '/v1/intention/') {
        const lacking = missing(json, 'amount', 'currency', 'payment_methods', 'billing_data.first_name', 'billing_data.last_name', 'billing_data.email', 'billing_data.phone_number');
        if (lacking.length) return no(400, { detail: `Missing: ${lacking.join(', ')}` });
        const sale = book.open({ amount: Number(json['amount']), currency: json['currency'], reference: str(json['special_reference']) ?? '', back: str(json['redirection_url']) ?? '', notify: str(json['notification_url']), key, body: json }, number());
        const secret = `practice_csk_${book.hex(16)}`;
        book.alias(secret, sale);
        return no(201, { id: `pi_test_${sale.id}`, client_secret: secret, special_reference: sale.reference, intention_order_id: Number(sale.id) + 1, status: 'intended' });
      }
      const touched = (sale: Sale | undefined) => (sale && !['open', 'left', 'expired'].includes(sale.state) ? sale : undefined);
      if (path.endsWith('/transaction_inquiry')) { const sale = touched(book.byReference(str(json['merchant_order_id']))); return sale ? { json: paymobTransaction(sale) } : no(404, { detail: 'Not found.' }); }
      if (path.startsWith('/api/acceptance/transactions/')) {
        const id = path.split('/').at(-1);
        const back = book.refund(id);
        if (back) return { json: paymobTransaction(back.sale, back.refund) };
        const sale = touched(book.find(id));
        return sale ? { json: paymobTransaction(sale) } : no(404, { detail: 'Not found.' });
      }
      const sale = book.find(str(json['transaction_id']));
      if (!sale) return no(404, { detail: 'Not found.' });
      const made = number();
      const amount = Number(json['amount_cents'] ?? 0);
      const problem = path.endsWith('/capture') ? take(sale, amount, book) : path.endsWith('/void') ? release(sale, book) : giveBack(sale, amount, made, book);
      if (problem) return no(400, { message: problem });
      return no(201, { ...paymobTransaction(sale, path.endsWith('/refund') ? sale.refunds.at(-1) : undefined), id: Number(path.endsWith('/refund') ? made : sale.id), success: true, pending: false });
    },
    notice(sale, news, secret) {
      const transaction = paymobTransaction(sale, news.about === 'refund' ? news.refund : undefined);
      const text = PAYMOB_SIGNED.map((path) => String(path.split('.').reduce<any>((value, name) => value?.[name], transaction) ?? '')).join('');
      return { body: JSON.stringify({ type: 'TRANSACTION', obj: transaction }), headers: {}, query: `hmac=${sign('sha512', secret, text)}` };
    },
  },
  thawani: {
    name: 'Thawani', hosts: ['uatcheckout.thawani.om'], offers: ['omannet'], secret: true,
    operation({ path, method }) {
      if (path === '/api/v1/checkout/session') return 'create';
      if (path.startsWith('/api/v1/checkout/reference/')) return 'findByReference';
      if (path.startsWith('/api/v1/checkout/session/') || path === '/api/v1/payments') return 'retrieve';
      return path.startsWith('/api/v1/refunds') ? (method === 'POST' ? 'refund' : 'retrieveRefund') : undefined;
    },
    handle({ path, method, json, query, key }, book) {
      const lost = no(404, { success: false, code: 4040, description: 'Not found' });
      if (path === '/api/v1/checkout/session' && method === 'POST') {
        const lacking = missing(json, 'client_reference_id', 'products', 'success_url', 'cancel_url');
        if (lacking.length) return no(400, { success: false, code: 4000, description: `Missing: ${lacking.join(', ')}` });
        const amount = (json['products'] as Json[]).reduce((sum, product) => sum + Number(product['unit_amount']) * Number(product['quantity']), 0);
        const sale = book.open({ amount, currency: 'OMR', reference: json['client_reference_id'], back: json['success_url'], cancel: json['cancel_url'], key, body: json }, `checkout_${book.hex(20)}`);
        book.alias(sale.id.slice(-12), sale);
        return thawani(thawaniSession(sale));
      }
      const id = decodeURIComponent(path.split('/').at(-1) ?? '');
      if (path.startsWith('/api/v1/checkout/')) { const sale = path.includes('/reference/') ? book.byReference(id) : book.find(id); return sale ? thawani(thawaniSession(sale)) : lost; }
      if (path === '/api/v1/payments') { const sale = book.find(query.get('checkout_invoice') ?? undefined); return thawani(sale?.state === 'paid' ? [{ payment_id: `pay_${sale.id.slice(-12)}`, status: 'successful', amount: sale.amount }] : []); }
      if (path === '/api/v1/refunds' && method === 'POST') {
        const sale = book.find(str(json['payment_id'])?.slice(4));
        const problem = sale ? giveBack(sale, Number(json['amount'] ?? sale.amount), `refund_${book.hex(8)}`, book) : 'Payment not found';
        return problem ? no(400, { success: false, code: 4001, description: problem }) : thawaniRefund({ sale: sale!, refund: sale!.refunds.at(-1)! });
      }
      const found = book.refund(id);
      return found ? thawaniRefund(found) : lost;
    },
    notice(sale, news, secret, book) {
      if (news.about !== 'payment' || sale.state !== 'paid') return undefined;
      const body = JSON.stringify({ event_type: 'checkout.completed', data: thawaniSession(sale) });
      const timestamp = String(Math.floor(book.now() / 1000));
      return { body, headers: { 'thawani-timestamp': timestamp, 'thawani-signature': sign('sha256', secret, `${body}-${timestamp}`) } };
    },
  },
  tamara: {
    name: 'Tamara', hosts: ['api-sandbox.tamara.co'], offers: ['tamara'], reserves: true, secret: true,
    operation({ path, method }) {
      if (path === '/checkout') return 'create';
      if (path === '/payments/capture' || path.endsWith('/authorise')) return 'capture';
      return path.endsWith('/cancel') ? 'void' : path.startsWith('/payments/simplified-refund/') ? 'refund' : path.startsWith('/orders/') && method === 'GET' ? 'retrieve' : undefined;
    },
    handle({ path, method, json, key }, book) {
      const wrong = (message: string, error_code: string, status = 400) => no(status, { message, errors: [{ error_code }] });
      if (path === '/checkout' && method === 'POST') {
        const lacking = missing(json, 'total_amount.amount', 'order_reference_id', 'items', 'consumer.phone_number', 'consumer.first_name', 'shipping_address.line1', 'shipping_address.city', 'merchant_url.success');
        if (lacking.length) return wrong(`Missing: ${lacking.join(', ')}`, 'invalid_input');
        const total = obj(json['total_amount']);
        const urls = obj(json['merchant_url']);
        const sale = book.open({ amount: minorOf(total['amount'], total['currency']), currency: total['currency'], reference: json['order_reference_id'], back: urls['success'], cancel: urls['cancel'], key, body: json, locale: str(json['locale'])?.slice(0, 2) }, book.uuid());
        return { json: { order_id: sale.id, checkout_id: book.uuid(), checkout_url: book.page(sale), status: 'new' } };
      }
      const id = path.startsWith('/orders/') ? path.split('/')[2] : path === '/payments/capture' ? str(json['order_id']) : path.split('/').at(-1);
      const sale = book.find(id);
      if (!sale) return wrong('Order not found', 'order_not_found', 404);
      const amount = minorOf(obj(json['total_amount'])['amount'], sale.currency);
      const made = book.uuid();
      if (path.endsWith('/authorise')) { if (sale.state !== 'reserved') return wrong('Order cannot be authorised', 'invalid_status', 409); sale.body = { ...sale.body, authorised: true }; return { json: tamaraOrder(sale) }; }
      if (path === '/payments/capture') {
        if (!sale.body['authorised']) return wrong('Order is not authorised', 'invalid_status', 409);
        const problem = take(sale, amount, book);
        return problem ? wrong(problem, 'invalid_status', 409) : { json: { ...tamaraOrder(sale), capture_id: made } };
      }
      if (path.endsWith('/cancel')) { const problem = release(sale, book); return problem ? wrong(problem, 'invalid_status', 409) : { json: { ...tamaraOrder(sale), cancel_id: made } }; }
      if (path.startsWith('/payments/simplified-refund/')) { const problem = giveBack(sale, amount, made, book, str(json['merchant_refund_id'])); return problem ? wrong(problem, 'invalid_amount') : { json: { ...tamaraOrder(sale), refund_id: made } }; }
      return { json: tamaraOrder(sale) };
    },
    notice(sale, news, secret, book) {
      const event = news.about === 'refund' ? 'order_refunded' : news.about === 'captured' ? 'order_captured' : news.about === 'voided' ? 'order_canceled' : { reserved: 'order_approved', declined: 'order_declined', expired: 'order_expired' }[sale.state as 'reserved'];
      if (!event) return undefined;
      const part = (value: Json) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
      const token = `${part({ typ: 'JWT', alg: 'HS256' })}.${part({ iss: 'Tamara', iat: Math.floor(book.now() / 1000), exp: Math.floor(book.now() / 1000) + 3600 })}`;
      return { body: JSON.stringify({ order_id: sale.id, order_reference_id: sale.reference, order_number: sale.reference, event_type: event, data: news.about === 'refund' ? { refund_id: news.refund.id } : [] }), headers: { authorization: `Bearer ${token}.${sign('sha256', secret, token, 'base64url')}` } };
    },
  },
};

/** The provider that answers at this host. */
export const actorAt = (host: string): string | undefined => Object.entries(ACTORS).find(([, { hosts }]) => hosts.some((name) => (typeof name === 'string' ? name === host : name.test(host))))?.[0];
