# Routing

`create` asks two questions: which providers can take this payment, and in which order to try them.
`payments.route(request)` answers both without contacting anyone. So does `simulate`, in the SDK and on every other surface,
which adds the fee estimate and the request that would make the payment:

```json
{
  "candidates": ["myfatoorah", "tap"],
  "excluded": [{ "provider": "moyasar", "reason": "does not serve KW" }],
  "rule": "Kuwait",
  "strategy": "priority"
}
```

## Which providers can

A provider is left out when it does not take the currency, country or method, cannot reserve or save a card as asked,
needs a request field you did not send, or is paused by its circuit breaker.

`country` is where the merchant account settles. Leave it out to route by currency alone.

`paymentMethod` picks providers that accept the method. Their page is limited to it only where they allow that
(`capabilities.offersOnly`).

## In which order

The first rule whose `when` matches decides. With no match, the candidates are `routing.providers`, or else every configured
provider in the order you listed them. In the environment, `PAYMENT_PROVIDER=moyasar,tap` sets the same list. A rule that matches but has no usable provider fails with `no_route`: it does not fall through.

`minAmount` and `maxAmount` are minor units of whatever the payment's currency is: 50000 is SAR 500.00 and KWD 50.000. **Give every
rule with an amount a `currency` as well.** `doctor` warns about one without.

| Strategy | Order |
| --- | --- |
| `priority` | As listed. The default |
| `weighted` | One is chosen by weight, the others follow for failover |
| `cost` | Cheapest first for this amount, from the `fees` you enter. A provider without fees comes last |
| `latency` | Fastest first, from this process's own measurements |

`weighted` hashes the reference instead of drawing a random number, so an order always returns to the same provider
and you can work out afterwards why it went there.

## When a provider fails

The next candidate is tried only when the first certainly did nothing: it could not be reached, or it was rate
limiting. A decline is final. So is a lost answer. So are refused credentials: a revoked key stops payments with
`authentication_error` instead of being hidden by the next provider, so alert on that code. `failover: false` turns moving on off.

Five technical failures in a row pause a provider for 30 seconds (`health: { failureThreshold, cooldownMs }`). They are counted
for each kind of request, so that status checks and searches that work do not hide payments that fail. Then **one** payment is
let through to test it. The others that arrive meanwhile go to the next provider, or fail with `provider_unavailable`. Declines do
not count. Status checks and refunds always go to the provider that holds the payment, paused or not.

Health and latency live in each process and start empty.
