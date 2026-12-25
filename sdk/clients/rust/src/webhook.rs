use crate::{Payment, Refund};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use std::{fmt, time::{SystemTime, UNIX_EPOCH}};

/// The header that carries the signature of a forwarded webhook.
pub const SIGNATURE_HEADER: &str = "x-bridrail-signature";

/// What the gateway forwards. Handle each `id` once: providers deliver again.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Event {
    pub id: String,
    pub r#type: String,
    pub provider: String,
    #[serde(default)]
    pub payment: Option<Payment>,
    #[serde(default)]
    pub refund: Option<Refund>,
}

/// The webhook is not genuine. Answer 401 and ignore its content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebhookError(pub &'static str);
impl fmt::Display for WebhookError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}
impl std::error::Error for WebhookError {}

/// Returns the event if the signature is genuine and at most five minutes old. Pass the body exactly as it
/// arrived.
pub fn verify_webhook(body: &[u8], signature: &str, secret: &str) -> Result<Event, WebhookError> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_secs());
    verify_at(body, signature, secret, now)
}

pub(crate) fn verify_at(body: &[u8], signature: &str, secret: &str, now: u64) -> Result<Event, WebhookError> {
    if secret.len() < 16 {
        return Err(WebhookError("The webhook secret must have at least 16 characters"));
    }
    let malformed = WebhookError("The signature is missing or malformed");
    let (time, claimed) = signature.strip_prefix("t=").and_then(|rest| rest.split_once(",v1=")).ok_or(malformed.clone())?;
    let sent: u64 = time.parse().map_err(|_| malformed.clone())?;
    if claimed.len() != 64 || !claimed.is_ascii() {
        return Err(malformed);
    }
    let claimed: Vec<u8> = (0..64).step_by(2).map(|i| u8::from_str_radix(&claimed[i..i + 2], 16)).collect::<Result<_, _>>().map_err(|_| malformed)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|_| WebhookError("The secret cannot be used"))?;
    mac.update(time.as_bytes());
    mac.update(b".");
    mac.update(body);
    // Compares in constant time.
    mac.verify_slice(&claimed).map_err(|_| WebhookError("The signature does not match"))?;
    if now.abs_diff(sent) > 300 {
        return Err(WebhookError("The webhook is too old"));
    }
    serde_json::from_slice(body).map_err(|_| WebhookError("The body is not an event"))
}

#[cfg(test)]
mod tests {
    use super::*;
    const SECRET: &str = "forwarding-secret-0123456789";
    const BODY: &str = r#"{"id":"evt-1","type":"payment.succeeded","provider":"mock","payment":{"id":"mock:1","provider":"mock","status":"succeeded","description":"طلب"}}"#;
    const SIGNATURE: &str = "t=1767225600,v1=64a9b17233609d67bd0789adad1cb2725e4a53622c70a46c76c8f82c2045dc8f";

    #[test]
    fn accepts_the_genuine_one_only() {
        let now = 1_767_225_700;
        let event = verify_at(BODY.as_bytes(), SIGNATURE, SECRET, now).unwrap();
        assert_eq!((event.r#type.as_str(), event.payment.unwrap().status), ("payment.succeeded", crate::PaymentStatus::Succeeded));
        let later = SIGNATURE.replace("5600", "5601");
        let changed = format!("{BODY} ");
        for (body, signature, secret, now) in [(&*changed, SIGNATURE, SECRET, now), (BODY, SIGNATURE, SECRET, now + 3600), (BODY, "", SECRET, now), (BODY, "t=1,v1=é", SECRET, now), (BODY, &*later, SECRET, now), (BODY, SIGNATURE, "", now)] {
            assert!(verify_at(body.as_bytes(), signature, secret, now).is_err(), "accepted {signature}");
        }
    }

    #[test]
    fn reads_a_status_from_the_future_as_unknown() {
        assert_eq!(serde_json::from_str::<crate::PaymentStatus>("\"teleported\"").unwrap(), crate::PaymentStatus::Unknown);
    }
}
