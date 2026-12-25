"""What the people who run the shop may see and do."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from . import orders

FILTERS = {"all", "open", "processing", "paid", "failed", "unresolved", "refunded"}
DAYS = {"today": 0, "week": 6, "month": 29}


def is_staff(request: Any) -> bool:
    """Who may see every order and send money back. Nobody, until you write it: return True only for your own staff."""
    return False


def since(period: str | None) -> datetime | None:
    """Midnight, as many days ago, where the shop is."""
    if period not in DAYS:
        return None
    midnight = datetime.now(ZoneInfo("__TIME_ZONE__")).replace(hour=0, minute=0, second=0, microsecond=0)
    return (midnight - timedelta(days=DAYS[period])).astimezone(UTC).replace(tzinfo=None)


def rows(status: str, period: str | None) -> list[dict[str, Any]]:
    """Only what the pages show. Names, addresses and phone numbers stay here."""
    return [
        {
            "reference": order.id,
            "status": order.status,
            "amount": order.amount,
            "currency": order.currency,
            "method": order.method,
            "provider": order.provider,
            "createdAt": f"{order.created_at.replace(tzinfo=None).isoformat()}Z",
            "paidAt": f"{order.paid_at.replace(tzinfo=None).isoformat()}Z" if order.paid_at else None,
            "refunded": order.refunded,
            "attempts": order.attempt if order.payment_id or order.paid_with else order.attempt - 1,
        }
        for order in orders.latest(status, since(period))
    ]
