"""What has to happen even if nobody opens a page. Run it every minute."""

from __future__ import annotations

import logging
from collections.abc import Callable

from . import checkout, orders

log = logging.getLogger(__name__)


def ship(order_id: str) -> None:
    """Replace this. It has to be safe to repeat: give the order number to the warehouse and to the e-mail service as their key."""
    log.warning("Ship %s", order_id)


# @if later
def take_reserved(order_id: str) -> None:
    """Takes the reserved money when the parcel leaves. It looks first, so a repeat takes nothing twice."""
    order = orders.find(order_id)
    if order is None or order.paid_with is None:
        raise RuntimeError("This order has no payment")
    payment = checkout.gateway.get_payment(payment_id=order.paid_with)
    if payment["status"] == "authorized":
        payment = checkout.gateway.capture_payment(payment_id=order.paid_with, idempotency_key=f"{order_id}/capture")
    if payment["status"] != "succeeded":
        raise RuntimeError(f"The money was not taken: the payment is {payment['status']}")


# @end
def ship_paid_orders(send: Callable[[str], None] = ship) -> None:
    """If the warehouse is down, the order stays on the list, and the next run tries again."""
    for order_id in orders.to_ship():
        try:
            # @if later
            take_reserved(order_id)
            # @end
            send(order_id)
            orders.mark_shipped(order_id)
        except Exception:
            log.exception("Not shipped yet: %s", order_id)


def settle_open_orders() -> None:
    """For the customer who never came back while no webhook arrived: asks the provider how the payment ended."""
    for order in orders.to_settle():
        try:
            checkout.look(order)
        except Exception:
            log.exception("Not settled yet: %s", order.id)


def run() -> None:
    settle_open_orders()
    ship_paid_orders()
