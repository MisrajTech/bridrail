//! A shop with axum. Run: BRIDRAIL_KEY=… WEBHOOK_FORWARD_SECRET=… cargo run --example axum
use axum::{body::Bytes, extract::{Path, State}, http::{HeaderMap, StatusCode}, response::Redirect, routing::post, Router};
use bridrail::{verify_webhook, Client, CreatePaymentInput, GetPaymentInput, PaymentStatus, SIGNATURE_HEADER};

async fn pay(State(payments): State<Client>, Path(number): Path<u32>) -> Result<Redirect, StatusCode> {
    // The amount comes from your own order, never from the browser.
    let input = CreatePaymentInput { amount: 15000, currency: "SAR".into(), reference: format!("order-{number}"), return_url: Some("https://shop.example/thanks".into()), ..Default::default() };
    let payment = payments.create_payment(&input).await.map_err(|error| {
        eprintln!("{error}; outcome {:?}", error.outcome);
        StatusCode::BAD_GATEWAY
    })?;
    // Store payment.id with the order, then send the customer on.
    let page = payment.next_action.and_then(|action| action.url).ok_or(StatusCode::BAD_GATEWAY)?;
    Ok(Redirect::to(&page))
}

async fn webhook(State(payments): State<Client>, headers: HeaderMap, body: Bytes) -> StatusCode {
    let secret = std::env::var("WEBHOOK_FORWARD_SECRET").unwrap_or_default();
    let signature = headers.get(SIGNATURE_HEADER).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let Ok(event) = verify_webhook(&body, signature, &secret) else { return StatusCode::UNAUTHORIZED };
    if let (true, Some(payment)) = (event.r#type == "payment.succeeded", event.payment) {
        // Ask again before you ship, and compare amount and currency with the order.
        match payments.get_payment(&GetPaymentInput { payment_id: payment.id }).await {
            Ok(paid) if paid.status == PaymentStatus::Succeeded => println!("paid: {:?} {:?} {:?}", paid.reference, paid.amount, paid.currency),
            Ok(_) => {}
            Err(_) => return StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
    StatusCode::NO_CONTENT
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = Router::new().route("/orders/{number}/pay", post(pay)).route("/webhooks/payments", post(webhook)).with_state(Client::from_env()?);
    axum::serve(tokio::net::TcpListener::bind("127.0.0.1:3000").await?, app).await?;
    Ok(())
}
