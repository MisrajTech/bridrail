# Error codes

"Again" means: the same request with the same `idempotencyKey` is safe to send. `outcome` always wins over the code.

| Code | Means | Again | Do |
| --- | --- | --- | --- |
| `ambiguous_outcome` | No readable answer to a change. Money may have moved | **no** | [unknown-outcome.md](unknown-outcome.md) |
| `provider_error` | An answer that cannot be read safely | **no** | Ask for the payment first |
| `idempotency_in_progress` | The same request is still running | wait | If it never ends, treat it as unknown |
| `provider_unavailable` | Not reached | yes | The SDK retried already |
| `rate_limited` | The provider answered 429 | yes | Wait for `retryAfterMs` |
| `declined` | The bank or provider refused | no | Another card, a new key. See `payment.failure.reason` |
| `invalid_request` | A field is missing or wrong | after a change | Read the message and `missing` |
| `no_route` | No configured provider takes it | after a change | Read `attempts` |
| `configuration_error` | The SDK is not set up | after a change | `doctor` |
| `authentication_error` | The provider refused the key | no | A person corrects it. No failover happens |
| `unsupported_operation` | The connector cannot do that | no | `providers <id>` |
| `not_found` | No such payment there | no | The id as returned, with `tap:` in front. Same environment? |
| `invalid_webhook` | Not proven genuine | no | Raw bytes, secret, `url` |
| `idempotency_conflict` | The key was used for another request | with a new key | Only if it is a new attempt |
| `permission_denied` | The grant does not allow it | no | Tell the person. Look for no other way |
| `limit_exceeded` | Over the grant's limit | no | Tell the person. Do not split it |
| `approval_required` | A person has to approve | with `approval` | Give them `approvalRequest` |

Command line: exit 0 done, 1 refused or failed with nothing moved, **3 the outcome is unknown: do not repeat**.

## Why a card was refused

`payment.failure.reason`: `insufficient_funds`, `expired_card`, `wrong_details`, `limit`, `not_allowed`, `authentication`, `refused`. With `refused` nothing more is known or should be said to the customer.
