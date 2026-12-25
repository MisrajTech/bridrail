"""The checkout: which ways to pay there are, starting a payment, and what a payment means for its order.

The page talks to this, this talks to the gateway, and the gateway to the payment provider. No card number and no
provider key ever comes here.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any
from urllib.parse import quote

from bridrail import Client, PaymentError

from . import orders
from .orders import Order

log = logging.getLogger(__name__)
settings: dict[str, Any] = json.loads((Path(__file__).parent / "checkout.json").read_text("utf-8"))
gateway = Client()  # BRIDRAIL_URL and BRIDRAIL_KEY
base = os.environ.get("PUBLIC_URL", "__PUBLIC_URL__")

#: After these it is not certain that nothing happened, whatever else the error says.
UNSURE = {"provider_error", "idempotency_in_progress", "idempotency_conflict"}
#: Every try makes a payment at a provider.
MOST_ATTEMPTS = 20

Answer = tuple[int, dict[str, Any]]


def session(order: Order) -> dict[str, Any]:
    """What the page needs to know. Nothing about the customer, and no name of a provider."""
    order = look(order)
    return {
        "order": {
            "id": order.id,
            "amount": order.amount,
            "currency": order.currency,
            "items": [
                {"name": item["name"], "quantity": item["quantity"], "unitAmount": item["unit_amount"]}
                for item in order.details.get("items", [])
            ],
        },
        "status": order.status,
        **({"declined": order.declined} if order.status == "failed" and order.declined else {}),
        "methods": [
            {name: value for name, value in method.items() if name != "paymentMethod"} for method in settings["methods"]
        ],
        "testMode": os.environ.get("PAYMENT_ENVIRONMENT", "sandbox") != "production",
        **settings["session"],
    }


def pay(order: Order, method_id: Any, locale: Any, seen: Any) -> Answer:
    """Starts a payment, or leads back to the page that is still open. The amount is the order's, never the browser's."""
    # Look before a second attempt: the customer may have paid on the page they left. If nobody can say, nobody pays.
    try:
        order = look(order, strict=True)
    except PaymentError:
        return 200, {"status": "processing"}
    if order.status not in ("open", "failed"):
        return 200, {"status": order.status}
    # The customer pressed a button with an amount on it, and the order may have changed since.
    if seen is not None and seen != order.amount:
        return 409, {"error": "changed"}
    method = next((method for method in settings["methods"] if method["id"] == method_id), None)
    if method is None:
        return 409, {"error": "method_unavailable"}
    if order.payment_id:
        if order.method == method_id and order.page_is_open():
            return 200, started(order)
        orders.end_attempt(order.id, order.payment_id, status="open")
    if order.attempt > MOST_ATTEMPTS:
        return 409, {"error": "none"}

    # The order is the lock: of all who press at this moment, on whatever server, one goes on.
    claimed = orders.claim_attempt(order.id, method_id, "ar" if locale == "ar" else "en")
    if claimed is None:
        return 409, {"error": "busy"}
    try:
        payment = gateway.create_payment(**request_for(claimed))
    except PaymentError as error:
        return not_started(claimed, error)
    orders.save_started(claimed.id, claimed.attempt, payment["id"], payment["provider"], payment.get("next_action"))
    if "next_action" not in payment:
        settle(claimed.id, payment)
    now = orders.find(claimed.id)
    assert now is not None
    return 200, started(now) if now.next_action else {"status": now.status}


def request_for(order: Order) -> dict[str, Any]:
    method = next(method for method in settings["methods"] if method["id"] == order.method)
    return {
        "amount": order.amount,
        "currency": order.currency,
        "reference": order.id,
        "return_url": f"{base}/api/checkout/return?order={quote(order.id)}",
        "locale": order.locale,
        "country": settings["country"],
        "payment_method": method.get("paymentMethod"),
        # Names this try. Sent again, it is the same payment, even if this server died in between.
        "idempotency_key": f"{order.id}/payment-{order.attempt}",
        **order.details,
    }


def started(order: Order) -> dict[str, Any]:
    # In the names that the page knows: the client writes them the Python way.
    action = {"scriptUrl" if name == "script_url" else name: value for name, value in (order.next_action or {}).items()}
    return {"status": "open", "next": action, "resultUrl": f"{base}/orders/{quote(order.id)}"}


def not_started(order: Order, error: PaymentError) -> Answer:
    log.error("The payment for order %s was not started: %s: %s", order.id, error.code, error)
    if error.code == "gateway_unreachable":
        # Our own gateway. It remembers this try by its key, so the next press sends the same one again.
        orders.repeat_attempt(order.id, order.attempt)
        return 502, {"error": "provider_unavailable"}
    if error.outcome == "unknown" or error.code in UNSURE:
        # The provider may have made a payment. Nobody may pay again, and no other provider is asked.
        orders.mark_unresolved(order.id, f"attempt {order.attempt}", "Nobody knows whether a payment was made")
        return 200, {"status": "unresolved"}
    orders.release_attempt(order.id, order.attempt)
    if error.code == "declined":
        return 402, {"error": "declined"}
    return 502, {"error": "provider_unavailable"}


def look(order: Order, strict: bool = False) -> Order:
    """Asks the provider how the last payment stands, and writes down what that means. ``strict`` raises when it does not say."""
    payment_id = order.payment_id or (order.last_payment_id if order.status == "failed" else None)
    if payment_id is None or order.status in ("paid", "refunded"):
        return order
    try:
        settle(order.id, gateway.get_payment(payment_id=payment_id))
    except PaymentError as error:
        # A provider that is away must not look like one that says no. The order stays what it is.
        log.error("Order %s could not be checked: %s", order.id, error.code)
        if strict:
            raise
    return orders.find(order.id) or order


def settle(order_id: str, payment: dict[str, Any]) -> None:
    """What a payment means for its order. The return, the webhook and the jobs all end here."""
    order = orders.find(order_id)
    if order is None:
        log.error("%s reports a payment for an order this shop does not know: %s", payment["provider"], order_id)
        return
    status = payment["status"]
    fits = payment.get("amount") == order.amount and payment.get("currency") == order.currency
    # @if !later
    if status == "authorized" and fits and order.status not in ("paid", "refunded"):
        # Pay-later companies only reserve the money. This takes it, once, whoever comes first. Until the answer is here
        # the order is being checked, so that nobody can pay again.
        orders.mark_processing(order_id)
        payment = gateway.capture_payment(
            payment_id=payment["id"], idempotency_key=f"{order_id}/capture-{payment['id']}"[:200]
        )
        status = payment["status"]
    taken = status in ("succeeded", "partially_refunded")
    # @else
    # Reserved money counts as paid here: it is taken when the parcel leaves. See jobs.py.
    taken = status in ("succeeded", "partially_refunded", "authorized")
    # @end
    ids = [payment["id"], payment.get("transaction_id")]
    if taken and fits and orders.mark_paid(order_id, payment.get("transaction_id") or payment["id"], order.amount):
        return
    if taken or status == "authorized":
        now = orders.find(order_id)
        if now is None or now.paid_with in ids:
            return  # The same payment again.
        reason = "Paid twice. Return this payment" if now.paid_with else "Another amount was paid than the order's"
        orders.mark_unresolved(order_id, payment["id"], reason)
    elif status == "refunded":
        orders.mark_refunded(order_id)
    elif status in ("processing", "unknown"):
        orders.mark_processing(order_id)
    elif status in ("failed", "canceled", "expired", "voided"):
        failure = payment.get("failure") or {}
        orders.end_attempt(
            order_id, payment["id"], status="failed", declined=failure.get("reason") or failure.get("code")
        )


def receive(event: dict[str, Any]) -> None:
    """A genuine webhook. It is only a hint: they come late and out of order, so the provider is asked again."""
    if "payment" not in event:
        return
    payment = gateway.get_payment(payment_id=event["payment"]["id"])
    reference = payment.get("reference") or event["payment"].get("reference")
    if reference:
        settle(reference, payment)


def refund(order_id: str, number: int, amount: int | None = None) -> dict[str, Any]:
    """Returns money. ``number`` counts the refunds you decided on for this order, and each one is sent once.

    ``amount`` is in whole minor units. Without it, everything that is left goes back.
    """
    row, known = orders.start_refund(order_id, number, amount)
    if known:
        # "started" without an end: somebody is sending it now, or was cut off. The money may be on its way.
        return {**row, "status": "unknown"} if row["status"] == "started" else row
    order = orders.find(order_id)
    assert order is not None and order.paid_with is not None
    try:
        status = gateway.refund_payment(
            payment_id=order.paid_with, amount=row["amount"], idempotency_key=f"{order_id}/refund-{number}"
        )["status"]
    except PaymentError as error:
        certain = error.outcome == "not_processed" and error.code not in UNSURE
        orders.finish_refund(order_id, number, "failed" if certain else "unknown")
        if certain:
            raise
        # The money may be on its way back. Look in the provider's dashboard before anybody refunds again.
        return {**row, "status": "unknown"}
    orders.finish_refund(order_id, number, status)
    return {**row, "status": status}
