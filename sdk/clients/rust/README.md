# Bridrail for Rust

Async, on `reqwest` with rustls.

```rust,ignore
use bridrail::{Client, CreatePaymentInput};

let client = Client::from_env()?; // BRIDRAIL_URL and BRIDRAIL_KEY
let payment = client.create_payment(&CreatePaymentInput {
    amount: 15000, currency: "SAR".into(), reference: "order_123".into(), // SAR 150.00
    return_url: Some("https://shop.example/thanks".into()),
    ..Default::default()
}).await?;
```

`verify_webhook(&body, signature, secret)` returns the event or an error. A status this version does not know is
read as `PaymentStatus::Unknown`. When `error.outcome` is `Outcome::Unknown`, the money may have moved: look before you
pay again. A shop with axum: [`examples/axum.rs`](examples/axum.rs).
