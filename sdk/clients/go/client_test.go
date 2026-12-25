package bridrail_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	bridrail "rails.brdgpay.com/go"
)

var run = os.Getenv("BRIDRAIL_RUN") + "-go"

func open(t *testing.T, url, key string) *bridrail.Client {
	t.Helper()
	if os.Getenv("BRIDRAIL_URL") == "" {
		t.Skip("needs a gateway: node scripts/test-clients.mjs go")
	}
	client, err := bridrail.New(url, key)
	if err != nil {
		t.Fatal(err)
	}
	return client
}

func must[T any](t *testing.T) func(T, error) T {
	return func(value T, err error) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
}

func fails(t *testing.T, err error, code string) *bridrail.Error {
	t.Helper()
	var problem *bridrail.Error
	if !errors.As(err, &problem) || problem.Code != code {
		t.Fatalf("got %v, want %s", err, code)
	}
	return problem
}

func TestDiscoversAndSimulates(t *testing.T) {
	client, ctx := open(t, "", ""), context.Background()
	found := false
	for _, provider := range must[*bridrail.ListProvidersResult](t)(client.ListProviders(ctx, bridrail.ListProvidersInput{Country: "SA", PaymentMethod: bridrail.PaymentMethodMada})).Providers {
		found = found || provider.ID == "moyasar"
	}
	simulation := must[*bridrail.SimulatePaymentResult](t)(client.SimulatePayment(ctx, bridrail.SimulatePaymentInput{Amount: 15000, Currency: "SAR", Reference: run + "-s", Customer: &bridrail.Customer{FirstName: "Noura"}}))
	if !found || !simulation.Accepted || simulation.Provider != "mock" || simulation.Policy.Decision != "allowed" {
		t.Fatalf("found %v, simulation %+v", found, simulation)
	}
}

func TestTakesAndReturnsAPayment(t *testing.T) {
	client, ctx := open(t, "", ""), context.Background()
	payment := must[*bridrail.Payment](t)
	order := bridrail.CreatePaymentInput{Amount: 15000, Currency: "SAR", Reference: run + "-1", Description: "طلب رقم ١"}
	created := payment(client.CreatePayment(ctx, order))
	if created.Status != bridrail.PaymentStatusRequiresAction || !strings.HasPrefix(created.NextAction.URL, "https://") {
		t.Fatalf("%+v", created)
	}
	if again := payment(client.CreatePayment(ctx, order)); again.ID != created.ID || !again.Replayed {
		t.Fatalf("%+v", again)
	}
	if paid := payment(client.GetPayment(ctx, bridrail.GetPaymentInput{PaymentID: created.ID})); paid.Status != bridrail.PaymentStatusSucceeded {
		t.Fatalf("%+v", paid)
	}
	refund := must[*bridrail.Refund](t)(client.RefundPayment(ctx, bridrail.RefundPaymentInput{PaymentID: created.ID, Amount: 5000}))
	if refund.Status != bridrail.RefundStatusSucceeded || refund.Amount != 5000 {
		t.Fatalf("%+v", refund)
	}
	held := payment(client.CreatePayment(ctx, bridrail.CreatePaymentInput{Amount: 15000, Currency: "SAR", Reference: run + "-2", Capture: bridrail.Bool(false)}))
	if part := payment(client.CapturePayment(ctx, bridrail.CapturePaymentInput{PaymentID: held.ID, Amount: 10000})); part.Amount != 10000 {
		t.Fatalf("%+v", part)
	}
}

func TestErrorsSayWhatHappened(t *testing.T) {
	client, ctx := open(t, "", ""), context.Background()
	create := func(c *bridrail.Client, amount int64, reference string) error {
		_, err := c.CreatePayment(ctx, bridrail.CreatePaymentInput{Amount: amount, Currency: "SAR", Reference: run + reference})
		return err
	}
	if fails(t, create(client, 0, "x"), "invalid_request").Status != 400 {
		t.Fatal("status")
	}
	if lost := fails(t, create(client, 15092, "-3"), "ambiguous_outcome"); lost.Outcome != "unknown" || lost.NextStep == "" {
		t.Fatalf("%+v", lost)
	}
	if fails(t, create(open(t, "", os.Getenv("BRIDRAIL_AGENT_KEY")), 99999, "-4"), "limit_exceeded").Status != 403 {
		t.Fatal("status")
	}
	nobody := open(t, "http://127.0.0.1:1", "")
	if fails(t, create(nobody, 1, "x"), "gateway_unreachable").Outcome != "unknown" {
		t.Fatal("outcome")
	}
	if _, err := client.GetPayment(ctx, bridrail.GetPaymentInput{}); err == nil {
		t.Fatal("an empty id was sent")
	}
	if key := os.Getenv("BRIDRAIL_KEY"); strings.Contains(fmt.Sprintf("%v %+v %#v", client, client, client), key) {
		t.Fatal("the key is printed")
	}
}

const secret = "forwarding-secret-0123456789"
const body = `{"id":"evt-1","type":"payment.succeeded","provider":"mock","payment":{"id":"mock:1","provider":"mock","status":"succeeded","description":"طلب"}}`
const signature = "t=1767225600,v1=64a9b17233609d67bd0789adad1cb2725e4a53622c70a46c76c8f82c2045dc8f"

func TestWebhooks(t *testing.T) {
	now := time.Unix(1767225700, 0)
	event, err := bridrail.VerifyWebhook([]byte(body), signature, secret, now)
	if err != nil || event.Type != "payment.succeeded" || event.Payment.Status != bridrail.PaymentStatusSucceeded {
		t.Fatal(event, err)
	}
	for _, bad := range []struct {
		body, signature string
		now             time.Time
	}{{body + " ", signature, now}, {body, signature, now.Add(time.Hour)}, {body, "", now}, {body, "t=1,v1=0", now}, {body, strings.Replace(signature, "5600", "5601", 1), now}} {
		if _, err := bridrail.VerifyWebhook([]byte(bad.body), bad.signature, secret, bad.now); !errors.Is(err, bridrail.ErrWebhook) {
			t.Fatal("accepted", bad)
		}
	}
	if _, err := bridrail.VerifyWebhook([]byte(body), signature, "", now); err == nil {
		t.Fatal("accepted an empty secret")
	}

	failing := errors.New("database is down")
	for _, c := range []struct {
		tamper bool
		result error
		want   int
	}{{false, nil, 204}, {true, nil, 401}, {false, failing, 500}} {
		stamp := fmt.Sprint(time.Now().Unix())
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(stamp + "." + body))
		sent := body
		if c.tamper {
			sent += " "
		}
		request := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(sent))
		request.Header.Set(bridrail.SignatureHeader, "t="+stamp+",v1="+hex.EncodeToString(mac.Sum(nil)))
		recorder := httptest.NewRecorder()
		bridrail.WebhookHandler(secret, func(*http.Request, *bridrail.Event) error { return c.result }).ServeHTTP(recorder, request)
		if recorder.Code != c.want {
			t.Fatalf("got %d, want %d", recorder.Code, c.want)
		}
	}
}
