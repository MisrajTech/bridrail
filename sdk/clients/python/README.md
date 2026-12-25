# Bridrail for Python

Take payments in the Middle East from Python: mada, KNET, BENEFIT, Apple Pay, Tabby and more, through 17 payment providers and one set of calls. Typed, no dependencies.

```sh
pip install bridrail-fintech
```

**You also need the gateway.** This package is a client. The part that talks to the payment providers is the Bridrail gateway, a small server that you run yourself, with your own provider account and keys. It needs Node.js 22:

```sh
npx bridrail-fintech serve --policy policy.json
```

All 17 connectors are experimental: tested offline, not yet in a provider's own sandbox. Make a sandbox payment with your own account first.

```python
from bridrail import Client

payments = Client()  # BRIDRAIL_URL and BRIDRAIL_KEY
payment = payments.create_payment(amount=15000, currency="SAR", reference="order_123", return_url="https://shop.example/thanks")
payment["next_action"]["url"]  # send the customer there

if payments.get_payment(payment_id=payment["id"])["status"] == "succeeded": ...
```

Amounts are whole minor units: `15000` is SAR 150.00. `AsyncClient` is the same with `await`.

## FastAPI

```python
from typing import Any
from fastapi import Depends, FastAPI
from bridrail import AsyncClient
from bridrail.fastapi import install_error_handler, webhook

app = FastAPI()
install_error_handler(app)
payments = AsyncClient()

@app.post("/webhooks/payments")
async def paid(event: dict[str, Any] = Depends(webhook())):  # 401 unless it is genuine
    if event["type"] == "payment.succeeded":
        payment = await payments.get_payment(payment_id=event["payment"]["id"])  # compare with your order
```

The whole shop: [`examples/fastapi_app.py`](https://github.com/MisrajTech/bridrail/blob/main/sdk/clients/python/examples/fastapi_app.py).

## Django and Flask

```python
from bridrail import WebhookError, verify_webhook

# Django: request.body, request.headers. Flask: request.get_data(), request.headers.
try:
    event = verify_webhook(request.body, request.headers.get("x-bridrail-signature"), settings.WEBHOOK_FORWARD_SECRET)
except WebhookError:
    return HttpResponse(status=401)
```

## Errors

```python
from bridrail import PaymentError

try:
    payments.refund_payment(payment_id=payment["id"], amount=5000)
except PaymentError as error:
    if error.outcome == "unknown": ...  # the money may have moved: look, do not repeat with a new key
    print(error.code, error.next_step)
```

## بالعربية

مكتبة <bdi>Python</bdi> لاستقبال المدفوعات في الشرق الأوسط: مدى وكي نت و<bdi>Apple Pay</bdi> وتابي وغيرها، عبر 17 مزوّد دفع. تتصل المكتبة ببوابة <bdi>Bridrail</bdi> التي تشغّلها على خادمك بحسابك ومفاتيحك أنت، ولا تعمل من دونها. التوثيق: https://rails.brdgpay.com/ar/docs/gateway
