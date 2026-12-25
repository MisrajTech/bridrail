// The order table. SQLite, so that it works at once. With another database keep the statements, and above all the
// conditions in their WHERE: they are what keeps two servers, or a slow answer, from paying or shipping twice.
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
//@if ts
import type { CheckoutOrder, CheckoutStatus, OrderChange } from 'bridrail-fintech-checkout/server';

/** What the providers may ask for. See the README for what yours insist on. */
export type Details = Pick<
  CheckoutOrder,
  'customer' | 'billing' | 'shipping' | 'items' | 'description' | 'shippingAmount' | 'taxAmount'
>;
export interface NewOrder extends Details {
  /** What the customer pays, in whole minor units: 15000 is SAR 150.00 and KWD 15.000. */
  amount: number;
  currency: string;
}
export interface Order extends NewOrder {
  id: string;
  status: CheckoutStatus;
  attempts: NonNullable<CheckoutOrder['attempts']>;
  /** Goes up with every write. */
  version: number;
  //@if delivery
  delivery: string;
  //@end
  /** The payment that paid for this order. Refunds go back through it. */
  paymentId?: string;
  /** What was really taken, and how much of it went back or is on its way back. */
  captured: number;
  refunded: number;
  createdAt: string;
  paidAt?: string;
}
export interface Refund {
  number: number;
  amount: number;
  status: 'started' | 'pending' | 'succeeded' | 'failed' | 'unknown';
}
/** Something that a person has to look at. */
export interface Review {
  orderId: string;
  paymentId: string;
  reason: string;
}
export type Filter = 'all' | CheckoutStatus;
type Row = Record<string, string | number | null>;
//@end

const path = process.env.DATABASE_PATH ?? '.data/shop.db';
if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
const db = new DatabaseSync(path);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS orders (
    id          TEXT PRIMARY KEY,
    amount      INTEGER NOT NULL CHECK (amount > 0),
    currency    TEXT NOT NULL,
    details     TEXT NOT NULL,
    //@if delivery
    delivery    TEXT NOT NULL,
    //@end
    status      TEXT NOT NULL DEFAULT 'open',
    attempts    TEXT NOT NULL DEFAULT '[]',
    version     INTEGER NOT NULL DEFAULT 1,
    payment_id  TEXT,
    captured    INTEGER NOT NULL DEFAULT 0,
    refunded    INTEGER NOT NULL DEFAULT 0,
    to_ship     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    paid_at     TEXT
  );
  CREATE INDEX IF NOT EXISTS orders_by_status ON orders (status, created_at);
  CREATE TABLE IF NOT EXISTS refunds (
    order_id    TEXT NOT NULL REFERENCES orders (id),
    number      INTEGER NOT NULL,
    amount      INTEGER NOT NULL CHECK (amount > 0),
    status      TEXT NOT NULL,
    PRIMARY KEY (order_id, number)
  );
  CREATE TABLE IF NOT EXISTS reviews (
    order_id    TEXT NOT NULL,
    payment_id  TEXT NOT NULL,
    reason      TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (order_id, payment_id, reason)
  );
`);

/** All of it or nothing. */
function transaction<T>(work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const toOrder = (row: Row): Order => ({
  ...(JSON.parse(String(row.details)) as Details),
  id: String(row.id),
  amount: Number(row.amount),
  currency: String(row.currency),
  status: row.status as CheckoutStatus,
  attempts: JSON.parse(String(row.attempts)) as Order['attempts'],
  version: Number(row.version),
  //@if delivery
  delivery: String(row.delivery),
  //@end
  captured: Number(row.captured),
  refunded: Number(row.refunded),
  createdAt: String(row.created_at),
  ...(row.payment_id ? { paymentId: String(row.payment_id) } : {}),
  ...(row.paid_at ? { paidAt: String(row.paid_at) } : {}),
});

/** Called by your cart, with prices from your own catalogue. The number cannot be guessed, because whoever has it can open the order. */
export function createOrder({ amount, currency, ...details }: NewOrder): string {
  const id = `o_${randomBytes(12).toString('hex')}`;
  //@if delivery
  db.prepare('INSERT INTO orders (id, amount, currency, details, delivery, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    amount,
    currency,
    JSON.stringify(details),
    FIRST_DELIVERY,
    new Date().toISOString(),
  );
  //@else
  db.prepare('INSERT INTO orders (id, amount, currency, details, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    amount,
    currency,
    JSON.stringify(details),
    new Date().toISOString(),
  );
  //@end
  return id;
}
//@if delivery
/** Free, so that the amount of a new order needs no delivery added to it. See delivery.ts. */
const FIRST_DELIVERY = 'standard';

/** Another way to deliver, and the amount that goes with it. Never once a payment was started: that one is for the old amount. */
export function setDelivery(id: string, delivery: string, amount: number, shippingAmount: number): void {
  db.prepare(
    `UPDATE orders SET delivery = ?, amount = ?, details = json_set(details, '$.shippingAmount', ?), version = version + 1
     WHERE id = ? AND attempts = '[]' AND status = 'open'`,
  ).run(delivery, amount, shippingAmount, id);
}
//@end
//@if address

/** Where the order goes, and to whom. */
export function setAddress(id: string, customer: Order['customer'], address: Order['shipping']): void {
  db.prepare(
    `UPDATE orders
     SET details = json_set(details, '$.customer', json(?), '$.shipping', json(?), '$.billing', json(?)), version = version + 1
     WHERE id = ? AND attempts = '[]' AND status = 'open'`,
  ).run(JSON.stringify(customer), JSON.stringify(address), JSON.stringify(address), id);
}
//@end

export function findOrder(id: string): Order | undefined {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Row | undefined;
  return row && toOrder(row);
}

/**
 * Keeps what the checkout learned about the payment. False when somebody else wrote since `version`: then nothing is
 * written, and the checkout reads the order again.
 */
export function savePayment(id: string, version: number, change: OrderChange, reviews: Review[]): boolean {
  return transaction(() => {
    const { attempts, status, before, payment } = change;
    const turnedPaid = status === 'paid' && before !== 'paid' && payment;
    const { changes } = turnedPaid
      ? // “Paid” and “to ship” are one write, so that a paid order cannot be forgotten.
        db
          .prepare(
            `UPDATE orders SET attempts = ?, status = 'paid', payment_id = ?, captured = ?, to_ship = 1, paid_at = ?, version = version + 1
             WHERE id = ? AND version = ?`,
          )
          .run(
            JSON.stringify(attempts),
            payment.transactionId ?? payment.id,
            payment.amount ?? 0,
            new Date().toISOString(),
            id,
            version,
          )
      : db
          .prepare('UPDATE orders SET attempts = ?, status = ?, version = version + 1 WHERE id = ? AND version = ?')
          .run(JSON.stringify(attempts), status, id, version);
    if (changes !== 1) return false;
    for (const review of reviews) addReview(review);
    return true;
  });
}

/** Paid, and not shipped yet. */
export function ordersToShip(): string[] {
  return db
    .prepare("SELECT id FROM orders WHERE to_ship = 1 AND status = 'paid' ORDER BY paid_at")
    .all()
    .map(({ id }) => String(id));
}
export function markShipped(id: string): void {
  db.prepare('UPDATE orders SET to_ship = 0 WHERE id = ?').run(id);
}

/** A payment was started, and its end is not known. */
export function ordersToSettle(): string[] {
  return db
    .prepare(
      "SELECT id FROM orders WHERE status IN ('open', 'processing', 'unresolved') AND attempts <> '[]' ORDER BY created_at LIMIT 200",
    )
    .all()
    .map(({ id }) => String(id));
}

/**
 * Writes a refund down before it is sent. The same number is the same refund, so `known` is true for a repeat, and it is
 * not sent again. Two refunds at once cannot return more than was taken.
 */
export function startRefund(id: string, number: number, amount?: number): { refund: Refund; known: boolean } {
  return transaction(() => {
    const row = db
      .prepare('SELECT number, amount, status FROM refunds WHERE order_id = ? AND number = ?')
      .get(id, number);
    if (row) return { refund: { ...row } as unknown as Refund, known: true };
    const order = findOrder(id);
    if (!order?.paymentId) throw new RangeError('Only a paid order can be refunded');
    const left = order.captured - order.refunded;
    const value = amount ?? left;
    if (!Number.isSafeInteger(value) || value <= 0 || value > left)
      throw new RangeError(`Cannot return ${value}: ${left} is left`);
    db.prepare("INSERT INTO refunds (order_id, number, amount, status) VALUES (?, ?, ?, 'started')").run(
      id,
      number,
      value,
    );
    countRefunds(id);
    return { refund: { number, amount: value, status: 'started' }, known: false };
  });
}
export function finishRefund(id: string, number: number, status: Refund['status']): void {
  transaction(() => {
    db.prepare('UPDATE refunds SET status = ? WHERE order_id = ? AND number = ?').run(status, id, number);
    countRefunds(id);
  });
}
/** Everything but a refused refund counts as money that went back. An order that got all of it back is refunded, and is not shipped. */
function countRefunds(id: string): void {
  db.prepare(
    `UPDATE orders SET refunded = (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = orders.id AND status <> 'failed'), version = version + 1
     WHERE id = ?`,
  ).run(id);
  db.prepare(
    "UPDATE orders SET status = CASE WHEN refunded >= captured THEN 'refunded' ELSE 'paid' END WHERE id = ? AND status IN ('paid', 'refunded')",
  ).run(id);
}

/** Once for each payment and reason. Send it to whoever looks after payments: nobody else will notice. */
function addReview({ orderId, paymentId, reason }: Review): void {
  const { changes } = db
    .prepare('INSERT OR IGNORE INTO reviews (order_id, payment_id, reason, created_at) VALUES (?, ?, ?, ?)')
    .run(orderId, paymentId, reason, new Date().toISOString());
  if (changes === 1) console.error('For a person:', orderId, paymentId, reason);
}
export function listReviews(): Review[] {
  return db
    .prepare('SELECT order_id, payment_id, reason FROM reviews ORDER BY created_at')
    .all()
    .map((row) => ({ orderId: String(row.order_id), paymentId: String(row.payment_id), reason: String(row.reason) }));
}

/** For the pages of the staff: newest first. */
export function listOrders({
  status = 'all',
  since = '',
  limit = 200,
}: { status?: Filter; since?: string; limit?: number } = {}): Order[] {
  return db
    .prepare(
      "SELECT * FROM orders WHERE (? = 'all' OR status = ?) AND created_at >= ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(status, status, since, limit)
    .map((row) => toOrder(row as Row));
}
