// Package shop is the shop's checkout: its orders, their payments, and the routes that the page talks to.
//
// The page talks to this, this talks to the gateway, and the gateway to the payment provider. No card number and no
// provider key ever comes here.
package shop

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"

	bridrail "rails.brdgpay.com/go"
)

//go:embed checkout.json
var settingsFile []byte

// mostAttempts for one order: every try makes a payment at a provider.
const mostAttempts = 20

type method struct {
	ID            string                 `json:"id"`
	Includes      []string               `json:"includes"`
	Split         int                    `json:"split,omitempty"`
	PaymentMethod bridrail.PaymentMethod `json:"paymentMethod,omitempty"`
}

type settings struct {
	Country string         `json:"country"`
	Methods []method       `json:"methods"`
	Session map[string]any `json:"session"`
}

// Checkout starts payments, and says what they mean for their orders.
type Checkout struct {
	orders   *Orders
	gateway  *bridrail.Client
	settings settings
	base     string
	testMode bool
}

// NewCheckout makes a checkout. base is the shop's public address, without a slash at the end.
func NewCheckout(orders *Orders, gateway *bridrail.Client, base string, testMode bool) *Checkout {
	c := &Checkout{orders: orders, gateway: gateway, base: base, testMode: testMode}
	if err := json.Unmarshal(settingsFile, &c.settings); err != nil {
		panic(fmt.Sprintf("checkout.json: %v", err)) // It is compiled in, so this is found by the first test.
	}
	return c
}

type answer = map[string]any

// session is what the page needs to know. Nothing about the customer, and no name of a provider.
func (c *Checkout) session(ctx context.Context, order *Order) (answer, error) {
	order, err := c.look(ctx, order, false)
	if err != nil {
		return nil, err
	}
	items := []answer{}
	for _, item := range order.Details.Items {
		items = append(items, answer{"name": item.Name, "quantity": item.Quantity, "unitAmount": item.UnitAmount})
	}
	methods := []method{}
	for _, one := range c.settings.Methods {
		one.PaymentMethod = "" // The page has no use for it.
		methods = append(methods, one)
	}
	session := answer{
		"order":    answer{"id": order.ID, "amount": order.Amount, "currency": order.Currency, "items": items},
		"status":   order.Status,
		"methods":  methods,
		"testMode": c.testMode,
	}
	if order.Status == "failed" && order.Declined != "" {
		session["declined"] = order.Declined
	}
	for name, value := range c.settings.Session {
		session[name] = value
	}
	return session, nil
}

// pay starts a payment, or leads back to the page that is still open. The amount is the order's; seen is only what the
// customer was shown.
func (c *Checkout) pay(ctx context.Context, order *Order, methodID, locale string, seen *int64) (int, answer, error) {
	// Look before a second attempt: the customer may have paid on the page they left. If nobody can say, nobody pays.
	order, err := c.look(ctx, order, true)
	if problem := (*bridrail.Error)(nil); errors.As(err, &problem) {
		return http.StatusOK, answer{"status": "processing"}, nil
	} else if err != nil {
		return 0, nil, err
	}
	if order.Status != "open" && order.Status != "failed" {
		return http.StatusOK, answer{"status": order.Status}, nil
	}
	if seen != nil && *seen != order.Amount {
		return http.StatusConflict, answer{"error": "changed"}, nil
	}
	if c.method(methodID) == nil {
		return http.StatusConflict, answer{"error": "method_unavailable"}, nil
	}
	if order.PaymentID != "" {
		if order.Method == methodID && order.pageIsOpen() {
			return http.StatusOK, c.started(order), nil
		}
		if err := c.orders.endAttempt(ctx, order.ID, order.PaymentID, "open", ""); err != nil {
			return 0, nil, err
		}
	}
	if order.Attempt > mostAttempts {
		return http.StatusConflict, answer{"error": "none"}, nil
	}
	if locale != "ar" {
		locale = "en"
	}
	// The order is the lock: of all who press at this moment, on whatever server, one goes on.
	order, err = c.orders.claimAttempt(ctx, order.ID, methodID, locale)
	if err != nil {
		return 0, nil, err
	}
	if order == nil {
		return http.StatusConflict, answer{"error": "busy"}, nil
	}

	// From here on a customer who closes the page must not stop us from writing down what happened.
	ctx = context.WithoutCancel(ctx)
	payment, err := c.gateway.CreatePayment(ctx, bridrail.CreatePaymentInput{
		Amount: order.Amount, Currency: order.Currency, Reference: order.ID,
		ReturnURL: c.base + "/api/checkout/return?order=" + url.QueryEscape(order.ID),
		Locale:    order.Locale, Country: c.settings.Country, PaymentMethod: c.method(order.Method).PaymentMethod,
		Customer: order.Details.Customer, Billing: order.Details.Billing, Shipping: order.Details.Shipping, Items: order.Details.Items,
		// Names this try. Sent again, it is the same payment, even if this server died in between.
		IdempotencyKey: fmt.Sprintf("%s/payment-%d", order.ID, order.Attempt),
	})
	if err != nil {
		return c.notStarted(ctx, order, err)
	}
	if err := c.orders.saveStarted(ctx, order.ID, order.Attempt, payment); err != nil {
		return 0, nil, err
	}
	if payment.NextAction == nil {
		if err := c.settle(ctx, order.ID, payment); err != nil {
			return 0, nil, err
		}
	}
	order, err = c.orders.Find(ctx, order.ID)
	if err != nil {
		return 0, nil, err
	}
	if order.NextAction == nil {
		return http.StatusOK, answer{"status": order.Status}, nil
	}
	return http.StatusOK, c.started(order), nil
}

func (c *Checkout) method(id string) *method {
	for index := range c.settings.Methods {
		if c.settings.Methods[index].ID == id {
			return &c.settings.Methods[index]
		}
	}
	return nil
}

func (c *Checkout) started(order *Order) answer {
	return answer{"status": "open", "next": order.NextAction, "resultUrl": c.base + "/orders/" + url.PathEscape(order.ID)}
}

func (c *Checkout) notStarted(ctx context.Context, order *Order, err error) (int, answer, error) {
	var problem *bridrail.Error
	if !errors.As(err, &problem) {
		return 0, nil, err
	}
	log.Printf("The payment for order %s was not started: %v", order.ID, problem)
	unavailable := answer{"error": "provider_unavailable"}
	if problem.Code == "gateway_unreachable" {
		// Our own gateway. It remembers this try by its key, so the next press sends the same one again.
		return http.StatusBadGateway, unavailable, c.orders.repeatAttempt(ctx, order.ID, order.Attempt)
	}
	if !certain(problem) {
		// The provider may have made a payment. Nobody may pay again, and no other provider is asked.
		return http.StatusOK, answer{"status": "unresolved"}, c.orders.markUnresolved(ctx, order.ID, fmt.Sprintf("attempt %d", order.Attempt), "Nobody knows whether a payment was made")
	}
	if problem.Code == "declined" {
		return http.StatusPaymentRequired, answer{"error": "declined"}, c.orders.releaseAttempt(ctx, order.ID, order.Attempt)
	}
	return http.StatusBadGateway, unavailable, c.orders.releaseAttempt(ctx, order.ID, order.Attempt)
}

// certain says whether nothing happened at the provider. After some errors that is not certain, whatever else they say.
func certain(problem *bridrail.Error) bool {
	switch problem.Code {
	case "provider_error", "idempotency_in_progress", "idempotency_conflict":
		return false
	}
	return problem.Outcome == "not_processed"
}

// look asks the provider how the last payment stands, and writes down what that means. strict returns the gateway's error
// when nobody could say.
func (c *Checkout) look(ctx context.Context, order *Order, strict bool) (*Order, error) {
	id := order.PaymentID
	if id == "" && order.Status == "failed" {
		id = order.LastPaymentID
	}
	if id == "" || order.Status == "paid" || order.Status == "refunded" {
		return order, nil
	}
	payment, err := c.gateway.GetPayment(ctx, bridrail.GetPaymentInput{PaymentID: id})
	if err == nil {
		err = c.settle(ctx, order.ID, payment)
	}
	if err != nil {
		var problem *bridrail.Error
		if strict || !errors.As(err, &problem) {
			return nil, err
		}
		// A provider that is away must not look like one that says no. The order stays what it is.
		log.Printf("Order %s could not be checked: %v", order.ID, problem)
	}
	return c.orders.Find(ctx, order.ID)
}

// settle says what a payment means for its order. The return, the webhook and the jobs all end here.
func (c *Checkout) settle(ctx context.Context, id string, payment *bridrail.Payment) error {
	order, err := c.orders.Find(ctx, id)
	if err != nil {
		return err
	}
	if order == nil {
		log.Printf("%s reports a payment for an order this shop does not know: %s", payment.Provider, id)
		return nil
	}
	fits := payment.Amount == order.Amount && payment.Currency == order.Currency
	//@if !later
	if payment.Status == "authorized" && fits && order.Status != "paid" && order.Status != "refunded" {
		// Pay-later companies only reserve the money. This takes it, once, whoever comes first. Until the answer is here the
		// order is being checked, so that nobody can pay again.
		if err := c.orders.markProcessing(ctx, id); err != nil {
			return err
		}
		payment, err = c.gateway.CapturePayment(ctx, bridrail.CapturePaymentInput{PaymentID: payment.ID, IdempotencyKey: short(id + "/capture-" + payment.ID)})
		if err != nil {
			return err
		}
	}
	taken := payment.Status == "succeeded" || payment.Status == "partially_refunded"
	//@else
	// Reserved money counts as paid here: it is taken when the parcel leaves. See jobs.go.
	taken := payment.Status == "succeeded" || payment.Status == "partially_refunded" || payment.Status == "authorized"
	//@end
	if taken && fits {
		paidWith := payment.TransactionID
		if paidWith == "" {
			paidWith = payment.ID
		}
		if first, err := c.orders.markPaid(ctx, id, paidWith, order.Amount); err != nil || first {
			return err
		}
	}
	switch {
	case taken || payment.Status == "authorized":
		now, err := c.orders.Find(ctx, id)
		if err != nil || now.PaidWith == payment.ID || (now.PaidWith != "" && now.PaidWith == payment.TransactionID) {
			return err // The same payment again.
		}
		reason := "Another amount was paid than the order's"
		if now.PaidWith != "" {
			reason = "Paid twice. Return this payment"
		}
		return c.orders.markUnresolved(ctx, id, payment.ID, reason)
	case payment.Status == "refunded":
		return c.orders.markRefunded(ctx, id)
	case payment.Status == "processing" || payment.Status == "unknown":
		return c.orders.markProcessing(ctx, id)
	case payment.Status == "failed" || payment.Status == "canceled" || payment.Status == "expired" || payment.Status == "voided":
		declined := ""
		if payment.Failure != nil {
			declined = payment.Failure.Code
			if payment.Failure.Reason != "" {
				declined = payment.Failure.Reason
			}
		}
		return c.orders.endAttempt(ctx, id, payment.ID, "failed", declined)
	}
	return nil
}

// receive handles a genuine webhook. It is only a hint: they come late and out of order, so the provider is asked again.
func (c *Checkout) receive(ctx context.Context, event *bridrail.Event) error {
	if event.Payment == nil {
		return nil
	}
	payment, err := c.gateway.GetPayment(ctx, bridrail.GetPaymentInput{PaymentID: event.Payment.ID})
	if err != nil {
		return err
	}
	reference := payment.Reference
	if reference == "" {
		reference = event.Payment.Reference
	}
	if reference == "" {
		return nil
	}
	return c.settle(ctx, reference, payment)
}

// Refund returns money. number counts the refunds you decided on for this order, and each one is sent once. amount is in
// whole minor units; with 0, everything that is left goes back.
func (c *Checkout) Refund(ctx context.Context, id string, number int, amount int64) (Refund, error) {
	ctx = context.WithoutCancel(ctx)
	refund, known, err := c.orders.startRefund(ctx, id, number, amount)
	if err != nil {
		return refund, err
	}
	if known {
		if refund.Status == "started" {
			// Somebody is sending it now, or was cut off. The money may be on its way.
			refund.Status = "unknown"
		}
		return refund, nil
	}
	order, err := c.orders.Find(ctx, id)
	if err != nil {
		return refund, err
	}
	sent, err := c.gateway.RefundPayment(ctx, bridrail.RefundPaymentInput{
		PaymentID: order.PaidWith, Amount: refund.Amount, IdempotencyKey: fmt.Sprintf("%s/refund-%d", id, number),
	})
	var problem *bridrail.Error
	switch {
	case err == nil:
		refund.Status = sent.Status
		return refund, c.orders.finishRefund(ctx, id, number, sent.Status)
	case errors.As(err, &problem) && certain(problem):
		refund.Status = "failed"
		return refund, errors.Join(err, c.orders.finishRefund(ctx, id, number, "failed"))
	default:
		// The money may be on its way back. Look in the provider's dashboard before anybody refunds again.
		refund.Status = "unknown"
		return refund, c.orders.finishRefund(ctx, id, number, "unknown")
	}
}

// short keeps a key within what the gateway takes.
func short(key string) string { return key[:min(len(key), 200)] }
