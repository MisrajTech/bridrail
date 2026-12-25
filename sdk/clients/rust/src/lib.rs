//! Client for the Bridrail gateway: one contract for payment providers in the GCC and Middle East.
//!
//! Nothing is retried. Sending the same request again is safe: the gateway returns the first result.

mod operations;
mod webhook;

pub use operations::*;
pub use webhook::{verify_webhook, Event, WebhookError, SIGNATURE_HEADER};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{fmt, time::Duration};

/// Talks to a gateway. Cheap to clone, and every clone shares one connection pool.
#[derive(Clone)]
pub struct Client {
    url: String,
    key: String,
    http: reqwest::Client,
}

/// Leaves out the key.
impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Client").field("url", &self.url).finish_non_exhaustive()
    }
}

/// Whether anything may have happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// Nothing did.
    NotProcessed,
    /// The money may have moved. Do not pay again; look first.
    #[default]
    #[serde(other)]
    Unknown,
}

/// What went wrong, and what to do now.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Error {
    /// HTTP status, or 0 when there was no answer.
    #[serde(skip)]
    pub status: u16,
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub outcome: Outcome,
    #[serde(default)]
    pub retryable: bool,
    #[serde(default)]
    pub next_step: Option<String>,
    #[serde(flatten)]
    pub details: Box<ErrorDetails>,
}

/// The rest of what the gateway knows about an error.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ErrorDetails {
    pub provider: Option<String>,
    pub provider_code: Option<String>,
    /// Fields or environment variables that are needed.
    pub missing: Vec<String>,
    /// For `approval_required`: give this to a person.
    pub approval_request: Option<String>,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for Error {}

impl Error {
    fn local(code: &str, message: String, outcome: Outcome, status: u16) -> Self {
        Self { status, code: code.into(), message, outcome, retryable: false, next_step: None, details: Box::default() }
    }
    fn unreachable(method: &str, cause: &reqwest::Error) -> Self {
        let outcome = if method == "GET" { Outcome::NotProcessed } else { Outcome::Unknown };
        let next = "Send the same request again. If the first one arrived, the gateway returns its result.";
        Self { next_step: Some(next.into()), ..Self::local("gateway_unreachable", cause.to_string(), outcome, 0) }
    }
}

impl Client {
    pub fn new(url: impl Into<String>, key: impl Into<String>) -> Result<Self, Error> {
        // Following a redirect would send the key to another address.
        let http = reqwest::Client::builder().timeout(Duration::from_secs(60)).redirect(reqwest::redirect::Policy::none()).build();
        let http = http.map_err(|e| Error::local("configuration_error", e.to_string(), Outcome::NotProcessed, 0))?;
        Ok(Self { url: url.into().trim_end_matches('/').into(), key: key.into(), http })
    }

    /// Reads `BRIDRAIL_URL` and `BRIDRAIL_KEY`.
    pub fn from_env() -> Result<Self, Error> {
        let key = std::env::var("BRIDRAIL_KEY").map_err(|_| Error::local("configuration_error", "Set BRIDRAIL_KEY".into(), Outcome::NotProcessed, 0))?;
        Self::new(std::env::var("BRIDRAIL_URL").unwrap_or_else(|_| "http://127.0.0.1:8080".into()), key)
    }

    async fn call<I: Serialize, O: DeserializeOwned>(&self, method: &str, path: &str, input: &I) -> Result<O, Error> {
        let invalid = |message: String| Error::local("invalid_request", message, Outcome::NotProcessed, 0);
        let mut fields: Map<String, Value> = match serde_json::to_value(input) {
            Ok(Value::Object(fields)) => fields,
            other => return Err(invalid(format!("the input is not an object: {other:?}"))),
        };
        let text = |value: &Value| value.as_str().map_or_else(|| value.to_string(), str::to_owned);
        let mut url = reqwest::Url::parse(&self.url).map_err(|e| invalid(e.to_string()))?;
        {
            let mut parts = url.path_segments_mut().map_err(|()| invalid("the gateway address has no path".into()))?;
            parts.pop_if_empty();
            for part in path.split('/').filter(|part| !part.is_empty()) {
                match part.strip_prefix('{').and_then(|part| part.strip_suffix('}')) {
                    Some(name) => match fields.remove(name).map(|value| text(&value)).filter(|value| !value.is_empty()) {
                        Some(value) => parts.push(&value),
                        None => return Err(invalid(format!("{name} is required"))),
                    },
                    None => parts.push(part),
                };
            }
        }
        let request = if method == "GET" {
            if !fields.is_empty() {
                url.query_pairs_mut().extend_pairs(fields.iter().map(|(name, value)| (name, text(value))));
            }
            self.http.get(url)
        } else {
            self.http.post(url).json(&fields)
        };
        let answer = request.bearer_auth(&self.key).header("user-agent", concat!("bridrail-rust/", env!("CARGO_PKG_VERSION"))).send().await.map_err(|e| Error::unreachable(method, &e))?;
        let status = answer.status();
        let body = answer.bytes().await.map_err(|e| Error::unreachable(method, &e))?;
        let unreadable = |why: String| Error::local("invalid_answer", format!("The gateway answered {status}: {why}"), Outcome::Unknown, status.as_u16());
        if status.is_success() {
            return serde_json::from_slice(&body).map_err(|e| unreadable(e.to_string()));
        }
        #[derive(Deserialize)]
        struct Problem {
            error: Error,
        }
        Err(match serde_json::from_slice::<Problem>(&body) {
            Ok(Problem { error }) => Error { status: status.as_u16(), ..error },
            Err(e) => unreadable(e.to_string()),
        })
    }
}
