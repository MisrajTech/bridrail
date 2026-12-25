"""A shop with FastAPI. Run: BRIDRAIL_KEY=… WEBHOOK_FORWARD_SECRET=… uvicorn examples.fastapi_app:app"""

import os
from typing import Any

from fastapi import Depends, FastAPI
from fastapi.responses import RedirectResponse

from bridrail import AsyncClient
from bridrail.fastapi import install_error_handler, webhook

app = FastAPI()
install_error_handler(app)
payments = AsyncClient()
orders: dict[str, dict[str, Any]] = {}  # your database


@app.post("/orders/{number}/pay")
async def pay(number: int) -> RedirectResponse:
    reference = f"{os.environ.get('BRIDRAIL_RUN', 'web')}-order-{number}"
    # The amount comes from your own order, never from the browser.
    order = orders.setdefault(reference, {"amount": 15000, "currency": "SAR", "paid": False})
    payment = await payments.create_payment(amount=order["amount"], currency=order["currency"], reference=reference, return_url="https://shop.example/thanks")
    order["payment_id"] = payment["id"]
    return RedirectResponse(payment["next_action"]["url"], status_code=303)


@app.post("/webhooks/payments")
async def paid(event: dict[str, Any] = Depends(webhook())) -> dict[str, bool]:
    if event["type"] == "payment.succeeded":
        # Ask again before you ship: status, amount and currency all have to match the order.
        payment = await payments.get_payment(payment_id=event["payment"]["id"])
        order = orders.get(payment.get("reference", ""))
        if order and (payment["status"], payment.get("amount"), payment.get("currency")) == ("succeeded", order["amount"], order["currency"]):
            order["paid"] = True
    return {"ok": True}
