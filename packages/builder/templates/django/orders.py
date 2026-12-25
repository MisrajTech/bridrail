"""Every change of an order. Keep the conditions in each ``filter``: they are what keeps two servers, or a slow answer,
from paying or shipping twice.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Case, F, Q, Sum, Value, When
from django.utils.timezone import now

from .models import Order, Refund, Review

log = logging.getLogger(__name__)
#: Nobody has paid yet, as far as we know.
UNPAID = ("open", "processing", "failed", "unresolved")
#: No call of the gateway takes this long. Whoever began and was silent for longer has died.
ABANDONED = timedelta(minutes=2)
#: How long a payment page is taken to be open. Providers keep theirs for longer.
PAGE_OPEN = timedelta(minutes=10)


def create(amount: int, currency: str, details: dict[str, Any]) -> str:
    """Called by your cart, with prices from your own catalogue. The number cannot be guessed: whoever has it can open the order."""
    return Order.objects.create(id=f"o_{secrets.token_hex(12)}", amount=amount, currency=currency, details=details).id


def find(order_id: str) -> Order | None:
    return Order.objects.filter(id=order_id).first()


def claim_attempt(order_id: str, method: str, locale: str) -> Order | None:
    """The order, for the one caller that may ask for a payment. A try that was begun and abandoned is taken up as it was."""
    claimed = (
        Order.objects.filter(id=order_id, status__in=("open", "failed"), payment_id=None)
        .filter(Q(started_at=None) | Q(started_at__lt=now() - ABANDONED))
        .update(
            method=Case(When(started_at=None, then=Value(method)), default=F("method")),
            locale=Case(When(started_at=None, then=Value(locale)), default=F("locale")),
            started_at=now(),
            status="open",
            declined=None,
        )
    )
    return find(order_id) if claimed else None


def save_started(
    order_id: str, attempt: int, payment_id: str, provider: str, next_action: dict[str, Any] | None
) -> None:
    """Before the customer leaves to pay."""
    Order.objects.filter(id=order_id, attempt=attempt).update(
        payment_id=payment_id, provider=provider, next_action=next_action, came_back=False
    )


def release_attempt(order_id: str, attempt: int) -> None:
    """The provider certainly made no payment. The next try gets a name of its own."""
    Order.objects.filter(id=order_id, attempt=attempt, payment_id=None).update(started_at=None, attempt=attempt + 1)


def repeat_attempt(order_id: str, attempt: int) -> None:
    """The gateway was not reached. The next press sends the very same try again."""
    Order.objects.filter(id=order_id, attempt=attempt, payment_id=None).update(started_at=now() - 2 * ABANDONED)


def end_attempt(order_id: str, payment_id: str, status: str, declined: str | None = None) -> None:
    """This payment is over. A slow look at an old payment must not erase a newer one, so it names the payment it means."""
    Order.objects.filter(id=order_id, payment_id=payment_id, status__in=("open", "processing", "failed")).update(
        status=status,
        declined=declined,
        attempt=F("attempt") + 1,
        last_payment_id=payment_id,
        payment_id=None,
        next_action=None,
        started_at=None,
    )


def mark_back(order_id: str) -> None:
    """The customer has been back from the payment page, which most providers do not open twice."""
    Order.objects.filter(id=order_id).update(came_back=True)


def mark_paid(order_id: str, payment_id: str, captured: int) -> bool:
    """True for the one call that turns the order to paid. “Paid” and “to ship” are one write, so a paid order cannot be forgotten."""
    return (
        Order.objects.filter(id=order_id, status__in=UNPAID, paid_with=None).update(
            status="paid", paid_with=payment_id, captured=captured, to_ship=True, paid_at=now()
        )
        == 1
    )


def mark_processing(order_id: str) -> None:
    Order.objects.filter(id=order_id, status__in=("open", "failed")).update(status="processing")


def mark_refunded(order_id: str) -> None:
    Order.objects.filter(id=order_id, status__in=(*UNPAID, "paid")).update(status="refunded")


def mark_unresolved(order_id: str, payment_id: str, reason: str) -> None:
    """Nobody may pay again until a person has looked. A paid order stays paid. Send this to whoever looks after payments."""
    Order.objects.filter(id=order_id, status__in=UNPAID).update(status="unresolved")
    _, new = Review.objects.get_or_create(order_id=order_id, payment_id=payment_id, reason=reason)
    if new:
        log.error("For a person: %s %s %s", order_id, payment_id, reason)


def list_reviews() -> list[dict[str, Any]]:
    return list(Review.objects.order_by("created_at").values("order_id", "payment_id", "reason", "created_at"))


def to_ship() -> list[str]:
    return list(Order.objects.filter(to_ship=True, status="paid").order_by("paid_at").values_list("id", flat=True))


def mark_shipped(order_id: str) -> None:
    Order.objects.filter(id=order_id).update(to_ship=False)


def to_settle() -> list[Order]:
    """A payment was started, and its end is not known."""
    open_ones = Order.objects.filter(status__in=("open", "processing", "unresolved")).exclude(payment_id=None)
    return list(open_ones.order_by("created_at")[:200])


def start_refund(order_id: str, number: int, amount: int | None) -> tuple[dict[str, Any], bool]:
    """Writes a refund down before it is sent. The same number is the same refund, and then the second value is True.

    The order is locked meanwhile, so two refunds at once cannot return more than was taken.
    """
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id).first()
        known = Refund.objects.filter(order_id=order_id, number=number).values("number", "amount", "status").first()
        if known:
            return dict(known), True
        if order is None or order.paid_with is None:
            raise ValueError("Only a paid order can be refunded")
        left = order.captured - order.refunded
        value = left if amount is None else amount
        if value <= 0 or value > left:
            raise ValueError(f"Cannot return {value}: {left} is left")
        Refund.objects.create(order=order, number=number, amount=value, status="started")
        _count_refunds(order_id)
    return {"number": number, "amount": value, "status": "started"}, False


def finish_refund(order_id: str, number: int, status: str) -> None:
    with transaction.atomic():
        Order.objects.select_for_update().filter(id=order_id).first()
        Refund.objects.filter(order_id=order_id, number=number).update(status=status)
        _count_refunds(order_id)


def _count_refunds(order_id: str) -> None:
    """Everything but a refused refund counts as money that went back. An order that got all of it back is not shipped."""
    total = (
        Refund.objects.filter(order_id=order_id).exclude(status="failed").aggregate(total=Sum("amount"))["total"] or 0
    )
    Order.objects.filter(id=order_id).update(refunded=total)
    Order.objects.filter(id=order_id, status__in=("paid", "refunded")).update(
        status=Case(When(refunded__gte=F("captured"), then=Value("refunded")), default=Value("paid"))
    )


def latest(status: str = "all", since: datetime | None = None, limit: int = 200) -> list[Order]:
    """For the pages of the staff: newest first."""
    found = Order.objects.order_by("-created_at")
    if status != "all":
        found = found.filter(status=status)
    if since is not None:
        found = found.filter(created_at__gte=since)
    return list(found[:limit])
