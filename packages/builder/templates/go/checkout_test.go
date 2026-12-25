package shop

// The whole life of an order, against a gateway of its own that only knows the practice provider "mock":
//
//	npm test --prefix gateway
//
// It takes no money and contacts nobody. The last two digits of an amount choose what happens: 01 declines, 92 never
// answers, and anything else is paid.

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	bridrail "rails.brdgpay.com/go"
)

const base = "https://shop.example"

type fixture struct {
	*testing.T
	*Checkout
	handler http.Handler
	staff   bool
	sent    []string
}

func newShop(t *testing.T) *fixture {
	t.Helper()
	orders, err := OpenOrders(filepath.Join(t.TempDir(), "shop.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = orders.Close() })
	gateway, err := bridrail.New("", "")
	if err != nil {
		t.Fatal(err)
	}
	f := &fixture{T: t, Checkout: NewCheckout(orders, gateway, base, true)}
	// The practice provider only has cards.
	f.settings.Country, f.settings.Methods = "__TEST_COUNTRY__", []method{{ID: "card", Includes: []string{}}}
	f.handler = Handler(f.Checkout, os.Getenv("WEBHOOK_FORWARD_SECRET"), func(*http.Request) bool { return f.staff })
	return f
}

func (f *fixture) newOrder(amount int64) string {
	f.Helper()
	id, err := f.orders.Create(context.Background(), amount, "__TEST_CURRENCY__", Details{Items: []bridrail.Item{{Name: "Test item", Quantity: 1, UnitAmount: amount}}})
	if err != nil {
		f.Fatal(err)
	}
	return id
}

func (f *fixture) ask(method, path string, body []byte, headers map[string]string) (*httptest.ResponseRecorder, map[string]any) {
	request := httptest.NewRequest(method, base+path, bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	recorder := httptest.NewRecorder()
	f.handler.ServeHTTP(recorder, request)
	var answer map[string]any
	_ = json.Unmarshal(recorder.Body.Bytes(), &answer)
	return recorder, answer
}

func (f *fixture) pay(id string) (int, map[string]any) {
	recorder, body := f.ask("POST", "/api/checkout/pay", []byte(fmt.Sprintf(`{"order": %q, "method": "card", "locale": "en"}`, id)), nil)
	return recorder.Code, body
}

func (f *fixture) comeBack(id string) *httptest.ResponseRecorder {
	recorder, _ := f.ask("GET", "/api/checkout/return?order="+id, nil, nil)
	return recorder
}

func (f *fixture) found(id string) *Order {
	f.Helper()
	order, err := f.orders.Find(context.Background(), id)
	if err != nil || order == nil {
		f.Fatalf("no order %s: %v", id, err)
	}
	return order
}

func (f *fixture) ship() []string {
	f.sent = nil
	f.shipPaidOrders(context.Background(), func(_ context.Context, id string) error {
		f.sent = append(f.sent, id)
		return nil
	})
	return f.sent
}

func (f *fixture) equal(got, want any, what string) {
	f.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		f.Errorf("%s: got %v, want %v", what, got, want)
	}
}

func TestPayComeBackAndShipOnce(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	_, session := f.ask("GET", "/api/checkout/session?order="+id, nil, nil)
	f.equal(session["status"], "open", "status")
	f.equal(session["testMode"], true, "test mode")
	_, paid := f.pay(id)
	f.equal(paid["next"].(map[string]any)["type"], "redirect", "where to")
	back := f.comeBack(id)
	f.equal(back.Code, http.StatusSeeOther, "the way back")
	f.equal(back.Header().Get("Location"), base+"/orders/"+id, "the way back")
	f.equal(f.found(id).Status, "paid", "status")
	f.equal(f.found(id).Captured, __AMOUNT__, "captured")

	f.shipPaidOrders(context.Background(), func(context.Context, string) error { return errors.New("warehouse down") })
	f.equal(f.ship(), []string{id}, "it stayed on the list")
	f.equal(f.ship(), []string{}, "and is shipped once")
	_, again := f.pay(id)
	f.equal(again["status"], "paid", "a paid order cannot be paid again")
}

func TestTheAmountComesFromTheOrder(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	recorder, _ := f.ask("POST", "/api/checkout/pay", []byte(fmt.Sprintf(`{"order": %q, "method": "card", "amount": 1}`, id)), nil)
	f.equal(recorder.Code, http.StatusConflict, "another amount")
	f.equal(f.found(id).PaymentID, "", "no payment")
}

func TestPressedThreeTimesAtOnce(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	var all sync.WaitGroup
	for range 3 {
		all.Add(1)
		go func() { defer all.Done(); f.pay(id) }()
	}
	all.Wait()
	f.equal(f.found(id).Attempt, 1, "one payment")
}

func TestALostAnswer(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__LOST__)
	for range 2 {
		_, body := f.pay(id)
		f.equal(body["status"], "unresolved", "nobody may pay again")
	}
	f.equal(f.found(id).Attempt, 1, "one try")
	f.equal(f.ship(), []string{}, "nothing is shipped")
	reviews, err := f.orders.Reviews(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	f.equal(len(reviews), 1, "a person hears of it")
}

func TestADeclinedCardCanBeTriedAgain(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__DECLINED__)
	f.pay(id)
	f.comeBack(id)
	f.equal(f.found(id).Status, "failed", "status")
	f.equal(f.found(id).Attempt, 2, "the next try has a name of its own")
	_, body := f.pay(id)
	f.equal(body["status"], "open", "tried again")
}

func TestWebhooks(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	f.pay(id)
	// Two spaces that a parser would not give back.
	body := []byte(fmt.Sprintf(`{"id": "event-1",  "type": "payment.succeeded", "provider": "mock", "payment": {"id": %q}}`, f.found(id).PaymentID))
	deliver := func(secret string) int {
		now := time.Now().Unix()
		mac := hmac.New(sha256.New, []byte(secret))
		fmt.Fprintf(mac, "%d.%s", now, body)
		recorder, _ := f.ask("POST", "/api/checkout/webhook", body, map[string]string{
			bridrail.SignatureHeader: fmt.Sprintf("t=%d,v1=%s", now, hex.EncodeToString(mac.Sum(nil))),
		})
		return recorder.Code
	}
	f.equal(deliver("somebody-elses-secret"), http.StatusUnauthorized, "forged")
	f.equal(f.found(id).Status, "open", "status")
	for range 2 {
		f.equal(deliver(os.Getenv("WEBHOOK_FORWARD_SECRET")), http.StatusNoContent, "genuine")
	}
	f.equal(f.found(id).Status, "paid", "status")
	f.equal(f.ship(), []string{id}, "shipped once")
}

func TestAnotherAmountGoesToAPerson(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	payment, err := f.gateway.CreatePayment(context.Background(), bridrail.CreatePaymentInput{Amount: 100, Currency: "__TEST_CURRENCY__", Reference: id})
	if err == nil {
		payment, err = f.gateway.GetPayment(context.Background(), bridrail.GetPaymentInput{PaymentID: payment.ID})
	}
	if err == nil {
		err = f.settle(context.Background(), id, payment)
	}
	if err != nil {
		t.Fatal(err)
	}
	f.equal(f.found(id).Status, "unresolved", "status")
	f.equal(f.ship(), []string{}, "nothing is shipped")
}

func TestRefunds(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	ctx := context.Background()
	if _, err := f.Refund(ctx, id, 1, 0); !errors.Is(err, ErrRefund) {
		t.Errorf("an unpaid order was refunded: %v", err)
	}
	f.pay(id)
	f.comeBack(id)
	for range 2 {
		refund, err := f.Refund(ctx, id, 1, 1000)
		f.equal(err, nil, "the same refund twice")
		f.equal(refund, Refund{1, 1000, "succeeded"}, "refund")
	}
	f.equal(f.found(id).Refunded, 1000, "sent once")
	if _, err := f.Refund(ctx, id, 2, __AMOUNT__); !errors.Is(err, ErrRefund) || !strings.Contains(err.Error(), "is left") {
		t.Errorf("more than was taken: %v", err)
	}
	_, err := f.Refund(ctx, id, 2, 0)
	f.equal(err, nil, "the rest")
	f.equal(f.found(id).Status, "refunded", "status")
	f.equal(f.ship(), []string{}, "a refunded order is not shipped")
}

func TestTheStaffPagesAreClosed(t *testing.T) {
	f := newShop(t)
	id := f.newOrder(__AMOUNT__)
	recorder, _ := f.ask("GET", "/api/staff/orders", nil, nil)
	f.equal(recorder.Code, http.StatusForbidden, "closed")
	f.equal(IsStaff(nil), false, "until IsStaff is written")
	f.staff = true
	recorder, _ = f.ask("GET", "/api/staff/orders?filter=open&period=today", nil, nil)
	if !strings.Contains(recorder.Body.String(), id) {
		t.Errorf("the order is missing: %s", recorder.Body)
	}
}
