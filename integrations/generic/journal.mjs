// Turns what happened to money into double-entry journal entries, as plain data that any accounting system can take.
//
// The id of an entry is made from the payment, refund, fee or settlement it stands for. The same event, however often it
// is delivered, gives the same id, so the system that receives it can refuse the second one.

const DIGITS = {
  ...Object.fromEntries('SAR AED QAR EGP TRY LBP SYP YER ILS MAD DZD IRR USD EUR GBP CHF INR PKR'.split(' ').map((code) => [code, 2])),
  ...Object.fromEntries('KWD BHD OMR JOD IQD TND LYD'.split(' ').map((code) => [code, 3])), JPY: 0,
};

/** 15000 SAR is "150.00", 1250 KWD is "1.250". On the digits, never through a float. */
export function decimal(minor, currency) {
  const digits = DIGITS[currency];
  if (digits === undefined) throw new Error(`The currency ${currency} is not in the table`);
  if (!Number.isSafeInteger(minor)) throw new Error(`Amounts are whole minor units, got ${minor}`);
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  return (minor < 0 ? '-' : '') + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);
}

function entry(kind, source, { date, reference, currency, memo }, lines) {
  const kept = lines.filter(([, debit, credit]) => debit || credit);
  const sum = (side) => kept.reduce((total, line) => total + line[side], 0);
  if (kept.length < 2 || sum(1) !== sum(2)) throw new Error(`The ${kind} ${source} does not balance: ${sum(1)} and ${sum(2)}`);
  if (kept.some(([account, debit, credit]) => !account || !Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit < 0 || credit < 0)) throw new Error(`The ${kind} ${source} has a line without an account or a whole amount`);
  return {
    id: `${kind}:${source}`, kind, date, reference, currency, memo,
    lines: kept.map(([account, debit, credit]) => ({ account, debit, credit, debitText: decimal(debit, currency), creditText: decimal(credit, currency) })),
  };
}

/**
 * accounts: { clearing, receivable, fees, bank, inputTax? }, as your chart of accounts names them. "clearing" is what the
 * provider owes you between the sale and the day it pays out.
 */
export function journal(accounts) {
  const day = (at) => new Date(at ?? Date.now()).toISOString().slice(0, 10);
  return {
    /** The customer paid: the provider owes you, and the customer no longer does. `payment` as get_payment returns it. */
    payment(payment, at) {
      // A partial refund came later, and has an entry of its own.
      if (!['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) throw new Error(`${payment.id} is ${payment.status}: nothing was taken`);
      return entry('payment', payment.transactionId ?? payment.id, { date: day(at), reference: payment.reference ?? payment.id, currency: payment.currency, memo: `Payment ${payment.reference ?? ''} by ${payment.provider}`.trim() }, [
        [accounts.clearing, payment.amount, 0], [accounts.receivable, 0, payment.amount],
      ]);
    },
    refund(refund, reference, at) {
      if (refund.status !== 'succeeded') throw new Error(`${refund.id} is ${refund.status}: nothing went back`);
      return entry('refund', refund.id, { date: day(at), reference: reference ?? refund.paymentId, currency: refund.currency, memo: `Refund of ${refund.paymentId}` }, [
        [accounts.receivable, refund.amount, 0], [accounts.clearing, 0, refund.amount],
      ]);
    },
    /** From the provider's statement: no webhook tells what a payment cost. `tax` is the part of the fee that is tax. */
    fee({ id, amount, tax = 0, currency, reference, date }) {
      return entry('fee', id, { date: day(date), reference: reference ?? id, currency, memo: `Provider fee for ${reference ?? id}` }, [
        [accounts.fees, amount, 0], [accounts.inputTax ?? accounts.fees, tax, 0], [accounts.clearing, 0, amount + tax],
      ]);
    },
    /** The provider paid out: from its statement, or from the bank's. `amount` is what arrived. */
    settlement({ id, amount, currency, reference, date }) {
      return entry('settlement', id, { date: day(date), reference: reference ?? id, currency, memo: `Payout ${reference ?? id}` }, [[accounts.bank, amount, 0], [accounts.clearing, 0, amount]]);
    },
  };
}

// A cell that begins like a formula would be run by a spreadsheet, and a reference can come from a customer.
const cell = (value) => { const text = /^[=+\-@\t\r]/.test(String(value)) && !/^-?\d/.test(String(value)) ? `'${value}` : String(value); return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };

/** One line for each side, for the import screen of a system without an API. */
export function toCsv(entries) {
  const rows = entries.flatMap(({ id, date, reference, currency, memo, lines }) => lines.map(({ account, debitText, creditText }) => [id, date, reference, account, debitText, creditText, currency, memo]));
  return `${[['entry_id', 'date', 'reference', 'account', 'debit', 'credit', 'currency', 'memo'], ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
