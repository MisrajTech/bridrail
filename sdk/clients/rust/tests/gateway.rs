//! The scenario every client passes, against a real gateway: `node scripts/test-clients.mjs rust`.
use bridrail::*;

fn run(suffix: &str) -> Option<String> {
    std::env::var("BRIDRAIL_RUN").ok().map(|run| format!("{run}-rs-{suffix}"))
}
fn order(reference: String) -> CreatePaymentInput {
    CreatePaymentInput { amount: 15000, currency: "SAR".into(), reference, ..Default::default() }
}

#[tokio::test]
async fn takes_and_returns_a_payment() -> Result<(), Error> {
    let Some(reference) = run("1") else { return Ok(()) };
    let client = Client::from_env()?;
    let found = client.list_providers(&ListProvidersInput { country: Some("SA".into()), payment_method: Some(PaymentMethod::Mada), ..Default::default() }).await?;
    assert!(found.providers.iter().any(|provider| provider.id == "moyasar"));
    let simulation = client.simulate_payment(&SimulatePaymentInput { amount: 15000, currency: "SAR".into(), reference: reference.clone(), customer: Some(Customer { first_name: Some("Noura".into()), ..Default::default() }), ..Default::default() }).await?;
    assert_eq!((simulation.accepted, simulation.provider.as_deref(), simulation.policy.decision.as_str()), (true, Some("mock"), "allowed"));

    let input = CreatePaymentInput { description: Some("طلب رقم ١".into()), ..order(reference) };
    let created = client.create_payment(&input).await?;
    assert_eq!(created.status, PaymentStatus::RequiresAction);
    assert!(created.next_action.unwrap().url.unwrap().starts_with("https://"));
    let again = client.create_payment(&input).await?;
    assert_eq!((&again.id, again.replayed), (&created.id, Some(true)));
    assert_eq!(client.get_payment(&GetPaymentInput { payment_id: created.id.clone() }).await?.status, PaymentStatus::Succeeded);
    let refund = client.refund_payment(&RefundPaymentInput { payment_id: created.id, amount: Some(5000), ..Default::default() }).await?;
    assert_eq!((refund.status, refund.amount), (RefundStatus::Succeeded, Some(5000)));

    let held = client.create_payment(&CreatePaymentInput { capture: Some(false), ..order(run("2").unwrap()) }).await?;
    assert_eq!(client.capture_payment(&CapturePaymentInput { payment_id: held.id, amount: Some(10000), ..Default::default() }).await?.amount, Some(10000));
    Ok(())
}

#[tokio::test]
async fn errors_say_what_happened() -> Result<(), Error> {
    let Some(reference) = run("3") else { return Ok(()) };
    let client = Client::from_env()?;
    let invalid = client.create_payment(&CreatePaymentInput { amount: 0, ..order("x".into()) }).await.unwrap_err();
    assert_eq!((invalid.code.as_str(), invalid.status, invalid.outcome), ("invalid_request", 400, Outcome::NotProcessed));
    let lost = client.create_payment(&CreatePaymentInput { amount: 15092, ..order(reference) }).await.unwrap_err();
    assert_eq!((lost.code.as_str(), lost.outcome, lost.next_step.is_some()), ("ambiguous_outcome", Outcome::Unknown, true));
    let agent = Client::new(std::env::var("BRIDRAIL_URL").unwrap(), std::env::var("BRIDRAIL_AGENT_KEY").unwrap())?;
    assert_eq!(agent.create_payment(&order(run("4").unwrap())).await.unwrap_err().code, "limit_exceeded");
    let nobody = Client::new("http://127.0.0.1:1", "k")?;
    assert_eq!(nobody.create_payment(&order("x".into())).await.unwrap_err().outcome, Outcome::Unknown);
    assert_eq!(nobody.get_payment(&GetPaymentInput { payment_id: "x".into() }).await.unwrap_err().outcome, Outcome::NotProcessed);
    assert!(!format!("{client:?}").contains(&std::env::var("BRIDRAIL_KEY").unwrap()));
    Ok(())
}
