# What proves a webhook

The SDK checks this for you. It matters when a secret is missing or a check fails.

| Provider | Proof | Then |
| --- | --- | --- |
| Tap | HMAC-SHA256 with the secret key | The payment is read from Tap, because your reference is not signed |
| PayTabs, Checkout.com, Thawani | HMAC-SHA256 over the body | Believed |
| HyperPay | AES-256-GCM: it decrypts with your key | Believed |
| Amazon Payment Services | SHA-256 or SHA-512 with the response phrase | Believed |
| Paymob | HMAC-SHA512 over 20 fields, in the query string | The payment is read from Paymob |
| noon | HMAC-SHA512 | The order is read from noon |
| MyFatoorah, iyzico | HMAC-SHA256 over chosen fields | The payment is read from the provider |
| Moyasar, Tabby, Tamara | A shared secret or token | The payment is read from the provider |
| ClickPay, Geidea, Paylink, Al Rajhi | See `npx bridrail-fintech providers <id>` | See its limits there |

## To watch

- **ClickPay, Al Rajhi, Geidea:** how they prove a webhook was not confirmed from text that they publish. See one accepted in the sandbox before you rely on it.
- **Every provider:** a webhook can be handled again after 24 hours, when its id is forgotten.

## `invalid_webhook`, in order of likelihood

1. A parser ran first. The log says "a body parser ran before the webhook handler", or the body was serialised again.
2. The secret is missing or belongs to the other environment.
3. A proxy changed the body or dropped a header.
4. `url` was not passed, with Paymob.
5. It is forged. Then 401 is the right answer.

Never turn the check off to "make it work", and never log the body or the headers to find out.
