// A journal entry in the shape that some accounting systems document. Each function returns a request and sends nothing.
// Shapes read on 2026-12-24: Zoho Books and Business Central from their API reference, Xero and QuickBooks Online from
// the definitions in the npm packages xero-node 21.0.0 and node-quickbooks 2.0.50. None was sent to a real account.

const headers = (token, more = {}) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json', ...more });
const signed = ({ debit, debitText, creditText }) => Number(debit ? debitText : `-${creditText}`);

export const targets = {
  /** Any system or middleware of yours: the entry as it is, with its id as the key. */
  json: ({ url, token }, entry) => ({ url, headers: headers(token, { 'idempotency-key': entry.id }), body: entry }),

  /** Arrives as a draft. Zoho has no key for repeats, so the relay's own record is what prevents a second one. */
  zohoBooks: ({ token, organization, base = 'https://www.zohoapis.com' }, entry) => ({
    url: `${base}/books/v3/journals?organization_id=${encodeURIComponent(organization)}`, headers: { ...headers(token), authorization: `Zoho-oauthtoken ${token}` },
    body: { journal_date: entry.date, reference_number: entry.id, notes: entry.memo, status: 'draft', line_items: entry.lines.map(({ account, debit, debitText, creditText }) => ({ account_id: account, debit_or_credit: debit ? 'debit' : 'credit', amount: Number(debit ? debitText : creditText), description: entry.reference })) },
  }),

  xero: ({ token, tenant }, entry) => ({
    url: 'https://api.xero.com/api.xro/2.0/ManualJournals', headers: headers(token, { 'xero-tenant-id': tenant, 'idempotency-key': entry.id.slice(0, 128) }),
    body: { ManualJournals: [{ Narration: `${entry.memo} [${entry.id}]`, Date: entry.date, Status: 'DRAFT', JournalLines: entry.lines.map((line) => ({ AccountCode: line.account, LineAmount: signed(line), Description: entry.reference })) }] },
  }),

  /** `requestid` makes QuickBooks Online return the first answer to a repeated request. */
  quickBooks: ({ token, company, base = 'https://quickbooks.api.intuit.com' }, entry, key) => ({
    url: `${base}/v3/company/${encodeURIComponent(company)}/journalentry?requestid=${key}`, headers: headers(token),
    body: { TxnDate: entry.date, PrivateNote: `${entry.memo} [${entry.id}]`, CurrencyRef: { value: entry.currency }, Line: entry.lines.map(({ account, debit, debitText, creditText }) => ({ DetailType: 'JournalEntryLineDetail', Amount: Number(debit ? debitText : creditText), Description: entry.reference, JournalEntryLineDetail: { PostingType: debit ? 'Debit' : 'Credit', AccountRef: { value: account } } })) },
  }),
};
