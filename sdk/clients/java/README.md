# Bridrail for Java

Java 17 or later, no dependencies: HTTP from the JDK, and a small JSON reader of its own, so nothing can clash with yours.

```java
Client payments = Client.fromEnvironment(); // BRIDRAIL_URL and BRIDRAIL_KEY
Payment payment = payments.createPayment(CreatePaymentInput.builder()
    .amount(15000L).currency("SAR").reference("order_123") // SAR 150.00
    .returnUrl("https://shop.example/thanks").build());
```

## Spring

```java
@Bean Client payments() { return Client.fromEnvironment(); }

@PostMapping("/webhooks/payments")
ResponseEntity<Void> webhook(@RequestBody byte[] body, @RequestHeader(name = Webhook.HEADER, required = false) String signature) {
    try {
        Webhook.Event event = Webhook.verify(body, signature, secret);
        if (event.type().equals("payment.succeeded")) {
            Payment payment = payments.getPayment(GetPaymentInput.builder().paymentId(event.payment().id()).build());
            // Compare status, amount and currency with your order.
        }
        return ResponseEntity.noContent().build();
    } catch (Webhook.NotGenuineException error) {
        return ResponseEntity.status(401).build();
    }
}
```

`PaymentException` has `code()`, `outcomeIsUnknown()`, `retryable()` and `nextStep()`. After an unknown outcome the money may
have moved: look before you pay again. A status this version does not know is `PaymentStatus.UNKNOWN`.
