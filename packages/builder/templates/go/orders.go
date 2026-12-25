package shop

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"time"

	_ "modernc.org/sqlite" // For another database, import its driver here and name it in OpenOrders.
	bridrail "rails.brdgpay.com/go"
)

const (
	// No call of the gateway takes this long. Whoever began and was silent for longer has died.
	abandoned = 2 * time.Minute
	// How long a payment page is taken to be open. Providers keep theirs for longer.
	pageOpen = 10 * time.Minute
)

const schema = `
CREATE TABLE IF NOT EXISTS orders (
	id              TEXT PRIMARY KEY,
	amount          BIGINT NOT NULL CHECK (amount > 0),
	currency        TEXT NOT NULL,
	details         TEXT NOT NULL,
	status          TEXT NOT NULL DEFAULT 'open',
	attempt         INTEGER NOT NULL DEFAULT 1,
	method          TEXT NOT NULL DEFAULT '',
	locale          TEXT NOT NULL DEFAULT '',
	started_at      BIGINT NOT NULL DEFAULT 0,
	payment_id      TEXT NOT NULL DEFAULT '',
	last_payment_id TEXT NOT NULL DEFAULT '',
	provider        TEXT NOT NULL DEFAULT '',
	next_action     TEXT NOT NULL DEFAULT '',
	came_back       INTEGER NOT NULL DEFAULT 0,
	declined        TEXT NOT NULL DEFAULT '',
	paid_with       TEXT NOT NULL DEFAULT '',
	captured        BIGINT NOT NULL DEFAULT 0,
	refunded        BIGINT NOT NULL DEFAULT 0,
	to_ship         INTEGER NOT NULL DEFAULT 0,
	created_at      BIGINT NOT NULL,
	paid_at         BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS refunds (
	order_id TEXT NOT NULL REFERENCES orders (id),
	number   INTEGER NOT NULL,
	amount   BIGINT NOT NULL CHECK (amount > 0),
	status   TEXT NOT NULL,
	PRIMARY KEY (order_id, number)
);
CREATE TABLE IF NOT EXISTS reviews (
	order_id   TEXT NOT NULL,
	payment_id TEXT NOT NULL,
	reason     TEXT NOT NULL,
	created_at BIGINT NOT NULL,
	PRIMARY KEY (order_id, payment_id, reason)
);`

const columns = `id, amount, currency, details, status, attempt, method, locale, started_at, payment_id, last_payment_id,
	provider, next_action, came_back, declined, paid_with, captured, refunded, created_at, paid_at`

// Details is what the providers may ask for. See the README for what yours insist on.
type Details struct {
	Customer *bridrail.Customer `json:"customer,omitempty"`
	Billing  *bridrail.Address  `json:"billing,omitempty"`
	Shipping *bridrail.Address  `json:"shipping,omitempty"`
	Items    []bridrail.Item    `json:"items,omitempty"`
}

// Order is one order, and what is known about its payment.
type Order struct {
	ID string
	// Amount is in whole minor units: 15000 is SAR 150.00 and KWD 15.000.
	Amount   int64
	Currency string
	Details  Details
	// Status is open, processing, paid, failed, unresolved or refunded.
	Status string
	// Attempt goes up when a try has ended, and names the payment at the gateway.
	Attempt       int
	Method        string
	Locale        string
	StartedAt     time.Time
	PaymentID     string
	LastPaymentID string
	Provider      string
	NextAction    *bridrail.NextAction
	CameBack      bool
	Declined      string
	// PaidWith is the payment that paid for this order. Refunds go back through it.
	PaidWith  string
	Captured  int64
	Refunded  int64
	CreatedAt time.Time
	PaidAt    time.Time
}

// pageIsOpen says whether the customer can be led back to the payment page, instead of to a second one.
func (o *Order) pageIsOpen() bool {
	return o.NextAction != nil && !o.CameBack && time.Since(o.StartedAt) < pageOpen
}

// Refund is money that goes back, counted by the shop.
type Refund struct {
	Number int                   `json:"number"`
	Amount int64                 `json:"amount"`
	Status bridrail.RefundStatus `json:"status"`
}

// Review is something that a person has to look at.
type Review struct{ OrderID, PaymentID, Reason string }

// ErrRefund means that this refund cannot be made, and that nothing was sent.
var ErrRefund = errors.New("not refundable")

// Orders is the order table. Keep the conditions in each WHERE: they are what keeps two servers, or a slow answer, from
// paying or shipping twice.
type Orders struct{ db *sql.DB }

// OpenOrders opens the table, and creates it the first time.
func OpenOrders(path string) (*Orders, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	// SQLite writes one at a time. Take this line out for another database.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		return nil, fmt.Errorf("creating the tables: %w", err)
	}
	return &Orders{db}, nil
}

// Close closes the database.
func (o *Orders) Close() error { return o.db.Close() }

// changed runs one write, and says whether its conditions held.
func (o *Orders) changed(ctx context.Context, query string, args ...any) (bool, error) {
	result, err := o.db.ExecContext(ctx, query, args...)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count == 1, err
}

func (o *Orders) change(ctx context.Context, query string, args ...any) error {
	_, err := o.changed(ctx, query, args...)
	return err
}

// Create is called by your cart, with prices from your own catalogue. The number cannot be guessed, because whoever has
// it can open the order.
func (o *Orders) Create(ctx context.Context, amount int64, currency string, details Details) (string, error) {
	random := make([]byte, 12)
	if _, err := rand.Read(random); err != nil {
		return "", err
	}
	id := "o_" + hex.EncodeToString(random)
	encoded, err := json.Marshal(details)
	if err != nil {
		return "", err
	}
	return id, o.change(ctx, `INSERT INTO orders (id, amount, currency, details, created_at) VALUES ($1, $2, $3, $4, $5)`,
		id, amount, currency, string(encoded), time.Now().UnixMilli())
}

func (o *Orders) list(ctx context.Context, rest string, args ...any) ([]*Order, error) {
	rows, err := o.db.QueryContext(ctx, `SELECT `+columns+` FROM orders `+rest, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var found []*Order
	for rows.Next() {
		var one Order
		var details, next string
		var started, created, paid int64
		if err := rows.Scan(&one.ID, &one.Amount, &one.Currency, &details, &one.Status, &one.Attempt, &one.Method, &one.Locale, &started,
			&one.PaymentID, &one.LastPaymentID, &one.Provider, &next, &one.CameBack, &one.Declined, &one.PaidWith, &one.Captured,
			&one.Refunded, &created, &paid); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(details), &one.Details); err != nil {
			return nil, err
		}
		if next != "" {
			if err := json.Unmarshal([]byte(next), &one.NextAction); err != nil {
				return nil, err
			}
		}
		one.StartedAt, one.CreatedAt, one.PaidAt = time.UnixMilli(started), time.UnixMilli(created), time.UnixMilli(paid)
		found = append(found, &one)
	}
	return found, rows.Err()
}

// Find returns nil when there is no such order.
func (o *Orders) Find(ctx context.Context, id string) (*Order, error) {
	found, err := o.list(ctx, `WHERE id = $1`, id)
	if err != nil || len(found) == 0 {
		return nil, err
	}
	return found[0], nil
}

// claimAttempt returns the order to the one caller that may ask for a payment, and nil to the others. A try that was
// begun and abandoned is taken up as it was.
func (o *Orders) claimAttempt(ctx context.Context, id, method, locale string) (*Order, error) {
	now := time.Now()
	claimed, err := o.changed(ctx, `
		UPDATE orders SET
			method = CASE WHEN started_at = 0 THEN $1 ELSE method END,
			locale = CASE WHEN started_at = 0 THEN $2 ELSE locale END,
			started_at = $3, status = 'open', declined = ''
		WHERE id = $4 AND status IN ('open', 'failed') AND payment_id = '' AND started_at < $5`,
		method, locale, now.UnixMilli(), id, now.Add(-abandoned).UnixMilli())
	if err != nil || !claimed {
		return nil, err
	}
	return o.Find(ctx, id)
}

// saveStarted runs before the customer leaves to pay.
func (o *Orders) saveStarted(ctx context.Context, id string, attempt int, payment *bridrail.Payment) error {
	next := ""
	if payment.NextAction != nil {
		encoded, err := json.Marshal(payment.NextAction)
		if err != nil {
			return err
		}
		next = string(encoded)
	}
	return o.change(ctx, `UPDATE orders SET payment_id = $1, provider = $2, next_action = $3, came_back = 0 WHERE id = $4 AND attempt = $5`,
		payment.ID, payment.Provider, next, id, attempt)
}

// releaseAttempt: the provider certainly made no payment. The next try gets a name of its own.
func (o *Orders) releaseAttempt(ctx context.Context, id string, attempt int) error {
	return o.change(ctx, `UPDATE orders SET started_at = 0, attempt = attempt + 1 WHERE id = $1 AND attempt = $2 AND payment_id = ''`, id, attempt)
}

// repeatAttempt: the gateway was not reached. The next press sends the very same try again.
func (o *Orders) repeatAttempt(ctx context.Context, id string, attempt int) error {
	return o.change(ctx, `UPDATE orders SET started_at = 1 WHERE id = $1 AND attempt = $2 AND payment_id = ''`, id, attempt)
}

// endAttempt: this payment is over. A slow look at an old payment must not erase a newer one, so it names the payment it
// means.
func (o *Orders) endAttempt(ctx context.Context, id, paymentID, status, declined string) error {
	return o.change(ctx, `
		UPDATE orders SET status = $1, declined = $2, attempt = attempt + 1, last_payment_id = payment_id, payment_id = '',
			next_action = '', started_at = 0
		WHERE id = $3 AND payment_id = $4 AND status IN ('open', 'processing', 'failed')`, status, declined, id, paymentID)
}

// markBack: the customer has been back from the payment page, which most providers do not open twice.
func (o *Orders) markBack(ctx context.Context, id string) error {
	return o.change(ctx, `UPDATE orders SET came_back = 1 WHERE id = $1`, id)
}

// markPaid is true for the one call that turns the order to paid. "Paid" and "to ship" are one write, so that a paid order
// cannot be forgotten.
func (o *Orders) markPaid(ctx context.Context, id, paymentID string, captured int64) (bool, error) {
	return o.changed(ctx, `
		UPDATE orders SET status = 'paid', paid_with = $1, captured = $2, to_ship = 1, paid_at = $3
		WHERE id = $4 AND status IN ('open', 'processing', 'failed', 'unresolved') AND paid_with = ''`,
		paymentID, captured, time.Now().UnixMilli(), id)
}

func (o *Orders) markProcessing(ctx context.Context, id string) error {
	return o.change(ctx, `UPDATE orders SET status = 'processing' WHERE id = $1 AND status IN ('open', 'failed')`, id)
}

func (o *Orders) markRefunded(ctx context.Context, id string) error {
	return o.change(ctx, `UPDATE orders SET status = 'refunded' WHERE id = $1 AND status <> 'refunded'`, id)
}

// markUnresolved: nobody may pay again until a person has looked. A paid order stays paid. Send this to whoever looks
// after payments.
func (o *Orders) markUnresolved(ctx context.Context, id, paymentID, reason string) error {
	if err := o.change(ctx, `UPDATE orders SET status = 'unresolved' WHERE id = $1 AND status IN ('open', 'processing', 'failed')`, id); err != nil {
		return err
	}
	first, err := o.changed(ctx, `INSERT INTO reviews (order_id, payment_id, reason, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
		id, paymentID, reason, time.Now().UnixMilli())
	if first {
		log.Printf("For a person: %s %s %s", id, paymentID, reason)
	}
	return err
}

// Reviews lists what a person has to look at.
func (o *Orders) Reviews(ctx context.Context) ([]Review, error) {
	rows, err := o.db.QueryContext(ctx, `SELECT order_id, payment_id, reason FROM reviews ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var found []Review
	for rows.Next() {
		var one Review
		if err := rows.Scan(&one.OrderID, &one.PaymentID, &one.Reason); err != nil {
			return nil, err
		}
		found = append(found, one)
	}
	return found, rows.Err()
}

func (o *Orders) toShip(ctx context.Context) ([]*Order, error) {
	return o.list(ctx, `WHERE to_ship = 1 AND status = 'paid' ORDER BY paid_at`)
}

func (o *Orders) markShipped(ctx context.Context, id string) error {
	return o.change(ctx, `UPDATE orders SET to_ship = 0 WHERE id = $1`, id)
}

// toSettle lists the orders whose payment was started, and whose end is not known.
func (o *Orders) toSettle(ctx context.Context) ([]*Order, error) {
	return o.list(ctx, `WHERE status IN ('open', 'processing', 'unresolved') AND payment_id <> '' ORDER BY created_at LIMIT 200`)
}

// startRefund writes a refund down before it is sent. The same number is the same refund, and then known is true. Without
// an amount, everything that is left goes back. The transaction holds the order, so that two refunds at once cannot
// return more than was taken.
func (o *Orders) startRefund(ctx context.Context, id string, number int, amount int64) (refund Refund, known bool, err error) {
	tx, err := o.db.BeginTx(ctx, nil)
	if err != nil {
		return refund, false, err
	}
	defer func() { _ = tx.Rollback() }()
	// The write comes first: it locks the order.
	if _, err = tx.ExecContext(ctx, `UPDATE orders SET refunded = refunded WHERE id = $1`, id); err != nil {
		return refund, false, err
	}
	refund.Number = number
	err = tx.QueryRowContext(ctx, `SELECT amount, status FROM refunds WHERE order_id = $1 AND number = $2`, id, number).Scan(&refund.Amount, &refund.Status)
	if !errors.Is(err, sql.ErrNoRows) {
		return refund, err == nil, err
	}
	var paidWith string
	var left int64
	err = tx.QueryRowContext(ctx, `SELECT paid_with, captured - refunded FROM orders WHERE id = $1`, id).Scan(&paidWith, &left)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && paidWith == "") {
		return refund, false, fmt.Errorf("%w: only a paid order can be refunded", ErrRefund)
	}
	if err != nil {
		return refund, false, err
	}
	if amount == 0 {
		amount = left
	}
	if amount <= 0 || amount > left {
		return refund, false, fmt.Errorf("%w: cannot return %d, %d is left", ErrRefund, amount, left)
	}
	refund.Amount, refund.Status = amount, "started"
	if _, err = tx.ExecContext(ctx, `INSERT INTO refunds (order_id, number, amount, status) VALUES ($1, $2, $3, 'started')`, id, number, amount); err != nil {
		return refund, false, err
	}
	if err = countRefunds(ctx, tx, id); err != nil {
		return refund, false, err
	}
	return refund, false, tx.Commit()
}

func (o *Orders) finishRefund(ctx context.Context, id string, number int, status bridrail.RefundStatus) error {
	tx, err := o.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `UPDATE refunds SET status = $1 WHERE order_id = $2 AND number = $3`, string(status), id, number); err != nil {
		return err
	}
	if err := countRefunds(ctx, tx, id); err != nil {
		return err
	}
	return tx.Commit()
}

// countRefunds: everything but a refused refund counts as money that went back. An order that got all of it back is not
// shipped.
func countRefunds(ctx context.Context, tx *sql.Tx, id string) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE orders SET refunded = (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = orders.id AND status <> 'failed')
		WHERE id = $1`, id); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
		UPDATE orders SET status = CASE WHEN refunded >= captured THEN 'refunded' ELSE 'paid' END
		WHERE id = $1 AND status IN ('paid', 'refunded')`, id)
	return err
}

// latest is for the pages of the staff: newest first.
func (o *Orders) latest(ctx context.Context, status string, since time.Time) ([]*Order, error) {
	return o.list(ctx, `WHERE ($1 = 'all' OR status = $1) AND created_at >= $2 ORDER BY created_at DESC LIMIT 200`, status, since.UnixMilli())
}
