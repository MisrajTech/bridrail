# Bridrail for Go

Standard library only.

```go
client, err := bridrail.New("", "") // BRIDRAIL_URL and BRIDRAIL_KEY
payment, err := client.CreatePayment(ctx, bridrail.CreatePaymentInput{
	Amount: 15000, Currency: "SAR", Reference: "order_123", ReturnURL: "https://shop.example/thanks", // SAR 150.00
})
http.Redirect(w, r, payment.NextAction.URL, http.StatusSeeOther)
```

Webhooks, with `net/http` and every router built on it:

```go
mux.Handle("POST /webhooks/payments", bridrail.WebhookHandler(secret, func(r *http.Request, event *bridrail.Event) error {
	if event.Type != "payment.succeeded" {
		return nil
	}
	// Ask again, and compare status, amount and currency with your order. An error makes the provider deliver again.
	payment, err := client.GetPayment(r.Context(), bridrail.GetPaymentInput{PaymentID: event.Payment.ID})
	...
}))
```

Errors:

```go
var problem *bridrail.Error
if errors.As(err, &problem) && problem.Outcome == "unknown" {
	// The money may have moved. Look before you pay again: problem.NextStep says how.
}
```

For your own timeouts or OpenTelemetry, pass `bridrail.WithHTTPClient(client)`.
