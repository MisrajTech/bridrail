import { AbstractPaymentProvider, BigNumber, MedusaError, PaymentActions, PaymentSessionStatus } from '@medusajs/framework/utils';
import type * as T from '@medusajs/framework/types';
import type * as Sdk from 'bridrail-fintech' with { 'resolution-mode': 'import' };
import type { Payment, Payments, PaymentsOptions, WebhookEvent } from 'bridrail-fintech' with { 'resolution-mode': 'import' };

export interface BridrailOptions {
  /** Where the customer lands afterwards, such as https://shop.example/checkout/return. `payment_session_id` is added. */
  returnUrl: string;
  /** The address of this Medusa server, such as https://api.shop.example. Providers send their webhooks there. */
  backendUrl?: string;
  /** This provider's own part of the webhook address: its `id` in medusa-config. Default "bridrail". */
  id?: string;
  /** Use this provider. Needed with more than one: Medusa's webhook address cannot tell them apart. */
  provider?: string;
  /** "now" takes reserved money at once. "later" leaves it to the Medusa admin. */
  capture?: 'now' | 'later';
  /** Whatever `new Payments({ … })` takes. Keys come from the environment when you leave this out. In production, pass a `store` that lasts. */
  payments?: PaymentsOptions;
}

/** What is kept with the session and the payment. Shoppers can read it, so nothing in it is secret. */
interface Data extends Record<string, unknown> { id: string; reference: string; amount: number; currency: string; refunded?: number }

interface Logger { error(text: string): void }

const TAKEN = ['succeeded', 'partially_refunded', 'refunded'];

export class BridrailPaymentProvider extends AbstractPaymentProvider<BridrailOptions> {
  static identifier = 'bridrail';
  readonly #options: BridrailOptions;
  readonly #logger: Logger | undefined;
  #loaded: Promise<{ sdk: typeof Sdk; payments: Payments }> | undefined;

  static validateOptions(options: Record<string, unknown>): void {
    if (!/^https?:\/\//.test(String(options['returnUrl'] ?? ''))) throw new MedusaError(MedusaError.Types.INVALID_ARGUMENT, 'bridrail: set returnUrl to the address the customer comes back to');
  }

  constructor(container: Record<string, unknown>, options: BridrailOptions) {
    super(container, options);
    this.#options = options;
    this.#logger = container['logger'] as Logger | undefined;
  }

  /** The SDK is an ES module, and Medusa loads providers as CommonJS. */
  #load() {
    return (this.#loaded ??= import('bridrail-fintech').then((sdk) => ({ sdk, payments: new sdk.Payments(this.#options.payments ?? {}) })));
  }

  async #webhookProvider(): Promise<string> {
    const { payments } = await this.#load();
    const only = this.#options.provider ?? (payments.providers.length === 1 ? payments.providers[0] : undefined);
    if (!only) throw new MedusaError(MedusaError.Types.INVALID_ARGUMENT, 'bridrail: more than one payment provider is configured. Name one in the option "provider", and add this module once for each');
    return only;
  }

  /** Asks the provider, and refuses an answer about somebody else's payment: the id in the session came from a browser. */
  async #ask(data: Data, session?: string): Promise<Payment> {
    const { payments } = await this.#load();
    const payment = await payments.retrieve(data.id);
    if (payment.reference !== data.reference || (session !== undefined && data.reference !== session)) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'bridrail: this payment belongs to another order');
    return payment;
  }

  async initiatePayment({ amount, currency_code, data, context }: T.InitiatePaymentInput): Promise<T.InitiatePaymentOutput> {
    const { sdk, payments } = await this.#load();
    const session = String(data?.['session_id'] ?? context?.idempotency_key ?? '');
    if (!session) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'bridrail: Medusa gave no payment session');
    const currency = currency_code.toUpperCase();
    const minor = sdk.fromDecimal(new BigNumber(amount).raw?.value, currency);
    if (minor === undefined || minor < 1) throw new MedusaError(MedusaError.Types.INVALID_DATA, `bridrail: ${String(new BigNumber(amount).numeric)} ${currency} is not an amount in that currency`);
    const back = new URL(this.#options.returnUrl);
    back.searchParams.set('payment_session_id', session);
    const { customer } = context ?? {};
    const address = customer?.billing_address;
    const full = <V extends object>(value: V) => Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined && part !== null && part !== '')) as V;
    try {
      const payment = await payments.create({
        amount: minor, currency, reference: session, returnUrl: back.href, cancelUrl: back.href,
        // The session and the amount name the attempt: the same request, sent twice, is one payment.
        idempotencyKey: `${session}:${minor}${currency}`,
        description: `Order ${session}`,
        ...(this.#options.provider ? { provider: this.#options.provider } : {}),
        ...(this.#options.capture === 'later' ? { capture: false } : {}),
        ...(this.#options.backendUrl ? { webhookUrl: `${this.#options.backendUrl.replace(/\/+$/, '')}/hooks/payment/bridrail_${this.#options.id ?? 'bridrail'}` } : {}),
        ...(customer ? { customer: full({ firstName: customer.first_name ?? '', lastName: customer.last_name ?? '', email: customer.email, phone: customer.phone ?? address?.phone ?? '' }) } : {}),
        ...(address ? { billing: full({ line1: [address.address_1, address.address_2].filter(Boolean).join(' '), city: address.city ?? '', state: address.province ?? '', postalCode: address.postal_code ?? '', country: address.country_code?.toUpperCase() ?? '' }) } : {}),
      });
      // The storefront sends the customer to data.next: a redirect, a form to post, or a card form to show.
      return { id: payment.id, status: PaymentSessionStatus.REQUIRES_MORE, data: { session_id: session, id: payment.id, reference: session, amount: minor, currency, refunded: 0, next: payment.nextAction } };
    } catch (error) {
      throw this.#explain(error, 'The payment could not be started');
    }
  }

  /** The cart changed. The page that is open asks for the old amount, so it is closed and a new one is made. */
  async updatePayment(input: T.UpdatePaymentInput): Promise<T.UpdatePaymentOutput> {
    const { sdk } = await this.#load();
    const data = input.data as Data | undefined;
    const currency = input.currency_code.toUpperCase();
    if (data?.id && data.currency === currency && sdk.fromDecimal(new BigNumber(input.amount).raw?.value, currency) === data.amount) return { data };
    if (data?.id) await this.deletePayment({ data });
    const { data: made, status } = await this.initiatePayment({ ...input, data: { session_id: data?.reference ?? data?.['session_id'] } });
    return { data: made, ...(status ? { status } : {}) };
  }

  /** Medusa drops a session. If the customer has paid on its page meanwhile, dropping it would lose the money. */
  async deletePayment({ data }: T.DeletePaymentInput): Promise<T.DeletePaymentOutput> {
    if (!data?.['id']) return { data: data ?? {} };
    const { payments } = await this.#load();
    const payment = await this.#ask(data as Data);
    if (TAKEN.includes(payment.status) || ['authorized', 'processing', 'unknown'].includes(payment.status)) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `bridrail: the payment ${payment.id} is ${payment.status}. Complete the cart before you change it`);
    // Not every provider can close its page. Then amount and reference are what protects the order.
    if (payment.status === 'requires_action') await payments.void(payment.id, { idempotencyKey: `${data['reference']}:void` }).catch(() => undefined);
    return { data };
  }

  async authorizePayment({ data, context }: T.AuthorizePaymentInput): Promise<T.AuthorizePaymentOutput> {
    const { payments } = await this.#load();
    const kept = data as Data;
    let payment = await this.#ask(kept, context?.session_id ?? context?.idempotency_key);
    if ((TAKEN.includes(payment.status) || payment.status === 'authorized') && (payment.amount !== kept.amount || payment.currency !== kept.currency)) {
      this.#logger?.error(`bridrail: ${payment.id} has ${payment.amount} ${payment.currency}, and the session asked for ${kept.amount} ${kept.currency}. Somebody has to look`);
      return { status: PaymentSessionStatus.ERROR, data: kept };
    }
    // Pay-later providers only reserve. A lost answer is found by asking, and the key makes a repeat harmless.
    if (payment.status === 'authorized' && this.#options.capture !== 'later') {
      payment = await payments.capture(payment.id, { idempotencyKey: `${kept.reference}:capture` }).catch(() => payment);
      if (payment.status === 'authorized') return { status: PaymentSessionStatus.PENDING_AUTHORIZATION, data: kept };
    }
    const status = {
      succeeded: PaymentSessionStatus.CAPTURED, partially_refunded: PaymentSessionStatus.CAPTURED, refunded: PaymentSessionStatus.ERROR, authorized: PaymentSessionStatus.AUTHORIZED,
      // Nobody may pay again while this is unclear.
      processing: PaymentSessionStatus.PENDING_AUTHORIZATION, unknown: PaymentSessionStatus.PENDING_AUTHORIZATION,
      requires_action: PaymentSessionStatus.REQUIRES_MORE, failed: PaymentSessionStatus.ERROR, expired: PaymentSessionStatus.ERROR, canceled: PaymentSessionStatus.CANCELED, voided: PaymentSessionStatus.CANCELED,
    }[payment.status];
    return { status, data: { ...kept, transactionId: payment.transactionId, status: payment.status } };
  }

  async getPaymentStatus(input: T.GetPaymentStatusInput): Promise<T.GetPaymentStatusOutput> {
    return this.authorizePayment(input);
  }

  async capturePayment({ data }: T.CapturePaymentInput): Promise<T.CapturePaymentOutput> {
    const { payments } = await this.#load();
    const kept = data as Data;
    const now = await this.#ask(kept);
    if (TAKEN.includes(now.status)) return { data: { ...kept, status: now.status } };
    try {
      // Medusa forgets a capture that failed and makes a new one, so the key is the payment's and not the capture's.
      const payment = await payments.capture(now.id, { idempotencyKey: `${kept.reference}:capture` });
      return { data: { ...kept, status: payment.status, transactionId: payment.transactionId } };
    } catch (error) { throw this.#explain(error, 'The money was not taken'); }
  }

  /**
   * Medusa drops its record of a refund whose answer was lost. So before anything is sent, what the provider has returned
   * is compared with what Medusa knows: a refund that did go through is recognised, and never sent twice.
   */
  async refundPayment({ data, amount, context }: T.RefundPaymentInput): Promise<T.RefundPaymentOutput> {
    const { sdk, payments } = await this.#load();
    const kept = data as Data;
    const minor = sdk.fromDecimal(new BigNumber(amount).raw?.value, kept.currency);
    if (minor === undefined || minor < 1) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'bridrail: that is not an amount in the currency of the payment');
    const before = await this.#ask(kept);
    const known = kept.refunded ?? 0;
    const returned = before.status === 'refunded' ? kept.amount : before.amountRefunded ?? 0;
    if (returned === known + minor) return { data: { ...kept, refunded: returned } };
    if (returned !== known) throw new MedusaError(MedusaError.Types.CONFLICT, `bridrail: the provider has returned ${sdk.toDecimal(returned, kept.currency)} ${kept.currency}, and Medusa knows of ${sdk.toDecimal(known, kept.currency)}. Look in the provider's dashboard before you return any more`);
    try {
      const refund = await payments.refund({ paymentId: before.id, amount: minor, currency: kept.currency, idempotencyKey: `${kept.reference}:refund:${known}:${minor}` });
      if (refund.status === 'failed') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'bridrail: the provider refused the refund');
      return { data: { ...kept, refunded: known + minor, lastRefund: refund.id } };
    } catch (error) { throw this.#explain(error, 'The refund was not confirmed'); }
  }

  async retrievePayment({ data }: T.RetrievePaymentInput): Promise<T.RetrievePaymentOutput> {
    const { raw: _, ...payment } = await this.#ask(data as Data);
    return { data: { ...data, ...payment } };
  }

  async cancelPayment({ data }: T.CancelPaymentInput): Promise<T.CancelPaymentOutput> {
    const { payments } = await this.#load();
    const kept = data as Data;
    const now = await this.#ask(kept);
    if (TAKEN.includes(now.status) && now.status !== 'refunded') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `bridrail: ${now.id} is already taken. Refund it instead`);
    if (now.status === 'authorized') {
      try { await payments.void(now.id, { idempotencyKey: `${kept.reference}:void` }); } catch (error) { throw this.#explain(error, 'The reservation was not released'); }
    }
    return { data: kept };
  }

  /** The signature is checked here. What Medusa does next asks the provider again, in authorizePayment. */
  async getWebhookActionAndData({ rawData, headers }: T.ProviderWebhookPayload['payload']): Promise<T.WebhookActionResult> {
    const { sdk, payments } = await this.#load();
    // An event bus with Redis hands a Buffer on as JSON.
    const body = Buffer.isBuffer(rawData) || typeof rawData === 'string' ? rawData : Buffer.from((rawData as unknown as { data: number[] }).data);
    let event: WebhookEvent;
    try {
      event = await payments.webhooks.verify({ provider: await this.#webhookProvider(), body, headers: headers as Record<string, string> });
    } catch (error) {
      this.#logger?.error(`bridrail: a webhook was refused: ${error instanceof Error ? error.message : 'unknown'}`);
      return { action: PaymentActions.NOT_SUPPORTED };
    }
    const { payment } = event;
    if (!payment?.reference || payment.amount === undefined || payment.currency === undefined) return { action: PaymentActions.NOT_SUPPORTED };
    const action = {
      succeeded: PaymentActions.SUCCESSFUL, authorized: this.#options.capture === 'later' ? PaymentActions.AUTHORIZED : PaymentActions.SUCCESSFUL, processing: PaymentActions.PENDING, requires_action: PaymentActions.REQUIRES_MORE,
      failed: PaymentActions.FAILED, expired: PaymentActions.FAILED, canceled: PaymentActions.CANCELED, voided: PaymentActions.CANCELED,
      partially_refunded: PaymentActions.NOT_SUPPORTED, refunded: PaymentActions.NOT_SUPPORTED, unknown: PaymentActions.NOT_SUPPORTED,
    }[payment.status];
    return { action, data: { session_id: payment.reference, amount: new BigNumber(sdk.toDecimal(payment.amount, payment.currency)) } };
  }

  #explain(error: unknown, what: string): Error {
    if (error instanceof MedusaError) return error;
    const { code, outcome, nextStep, message } = error as { code?: string; outcome?: string; nextStep?: string; message?: string };
    this.#logger?.error(`bridrail: ${code ?? 'error'}: ${message}`);
    return new MedusaError(outcome === 'unknown' ? MedusaError.Types.CONFLICT : MedusaError.Types.INVALID_DATA, `bridrail: ${what}${outcome === 'unknown' ? ', and the provider gave no answer. The money may have moved: look before you try again' : ''}. ${nextStep ?? ''}`.trim());
  }
}
