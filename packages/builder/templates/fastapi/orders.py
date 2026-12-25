"""The order table. SQLite, so that it works at once; set DATABASE_URL for another database.

Whatever the database, keep the conditions in each ``where``: they are what keeps two servers, or a slow answer, from
paying or shipping twice.
"""

from __future__ import annotations

import logging
import os
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Integer,
    MetaData,
    PrimaryKeyConstraint,
    String,
    Table,
    case,
    create_engine,
    func,
    insert,
    or_,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import StaticPool

log = logging.getLogger(__name__)
metadata = MetaData()
orders = Table(
    "orders",
    metadata,
    Column("id", String(64), primary_key=True),
    # Whole minor units: 15000 is SAR 150.00 and KWD 15.000.
    Column("amount", Integer, CheckConstraint("amount > 0"), nullable=False),
    Column("currency", String(3), nullable=False),
    # The customer, the addresses and the lines, in the words of the gateway's client.
    Column("details", JSON, nullable=False, default=dict),
    Column("status", String(12), nullable=False, default="open", index=True),
    # Which try this is. It goes up when one has ended, and names the payment at the gateway.
    Column("attempt", Integer, nullable=False, default=1),
    Column("method", String(20)),
    Column("locale", String(2)),
    Column("started_at", DateTime),
    Column("payment_id", String(255)),
    Column("last_payment_id", String(255)),
    Column("provider", String(40)),
    Column("next_action", JSON),
    Column("came_back", Boolean, nullable=False, default=False),
    Column("declined", String(40)),
    # The payment that paid for this order. Refunds go back through it.
    Column("paid_with", String(255)),
    Column("captured", Integer, nullable=False, default=0),
    Column("refunded", Integer, nullable=False, default=0),
    Column("to_ship", Boolean, nullable=False, default=False),
    Column("created_at", DateTime, nullable=False),
    Column("paid_at", DateTime),
)
refunds = Table(
    "refunds",
    metadata,
    Column("order_id", String(64), nullable=False),
    Column("number", Integer, nullable=False),
    Column("amount", Integer, CheckConstraint("amount > 0"), nullable=False),
    Column("status", String(12), nullable=False),
    PrimaryKeyConstraint("order_id", "number"),
)
# What a person has to look at.
reviews = Table(
    "reviews",
    metadata,
    Column("order_id", String(64), nullable=False),
    Column("payment_id", String(255), nullable=False),
    Column("reason", String(200), nullable=False),
    Column("created_at", DateTime, nullable=False),
    PrimaryKeyConstraint("order_id", "payment_id", "reason"),
)

url = os.environ.get("DATABASE_URL", "sqlite:///shop.db")
engine = (
    create_engine(url, poolclass=StaticPool, connect_args={"check_same_thread": False})
    if url == "sqlite://"
    else create_engine(url)
)
metadata.create_all(engine)

#: Nobody has paid yet, as far as we know.
UNPAID = ("open", "processing", "failed", "unresolved")
#: No call of the gateway takes this long. Whoever began and was silent for longer has died.
ABANDONED = timedelta(minutes=2)
#: How long a payment page is taken to be open. Providers keep theirs for longer.
PAGE_OPEN = timedelta(minutes=10)


def now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


@dataclass(frozen=True)
class Order:
    id: str
    amount: int
    currency: str
    details: dict[str, Any]
    status: str
    attempt: int
    method: str | None
    locale: str | None
    started_at: datetime | None
    payment_id: str | None
    last_payment_id: str | None
    provider: str | None
    next_action: dict[str, Any] | None
    came_back: bool
    declined: str | None
    paid_with: str | None
    captured: int
    refunded: int
    to_ship: bool
    created_at: datetime
    paid_at: datetime | None

    def page_is_open(self) -> bool:
        """The customer can still be led back to the payment page, instead of to a second one."""
        return bool(self.next_action and not self.came_back and self.started_at and now() - self.started_at < PAGE_OPEN)


def _changed(statement: Any) -> bool:
    """Runs one write, and says whether its conditions held."""
    with engine.begin() as connection:
        return connection.execute(statement).rowcount == 1


def create(amount: int, currency: str, details: dict[str, Any]) -> str:
    """Called by your cart, with prices from your own catalogue. The number cannot be guessed: whoever has it can open the order."""
    order_id = f"o_{secrets.token_hex(12)}"
    with engine.begin() as connection:
        connection.execute(
            insert(orders).values(id=order_id, amount=amount, currency=currency, details=details, created_at=now())
        )
    return order_id


def find(order_id: str) -> Order | None:
    with engine.connect() as connection:
        row = connection.execute(select(orders).where(orders.c.id == order_id)).mappings().first()
    return Order(**row) if row else None


def claim_attempt(order_id: str, method: str, locale: str) -> Order | None:
    """The order, for the one caller that may ask for a payment. A try that was begun and abandoned is taken up as it was."""
    fresh = orders.c.started_at.is_(None)
    claimed = _changed(
        update(orders)
        .where(orders.c.id == order_id, orders.c.status.in_(("open", "failed")), orders.c.payment_id.is_(None))
        .where(or_(fresh, orders.c.started_at < now() - ABANDONED))
        .values(
            method=case((fresh, method), else_=orders.c.method),
            locale=case((fresh, locale), else_=orders.c.locale),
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
    _changed(
        update(orders)
        .where(orders.c.id == order_id, orders.c.attempt == attempt)
        .values(payment_id=payment_id, provider=provider, next_action=next_action, came_back=False)
    )


def release_attempt(order_id: str, attempt: int) -> None:
    """The provider certainly made no payment. The next try gets a name of its own."""
    _changed(
        update(orders)
        .where(orders.c.id == order_id, orders.c.attempt == attempt, orders.c.payment_id.is_(None))
        .values(started_at=None, attempt=attempt + 1)
    )


def repeat_attempt(order_id: str, attempt: int) -> None:
    """The gateway was not reached. The next press sends the very same try again."""
    _changed(
        update(orders)
        .where(orders.c.id == order_id, orders.c.attempt == attempt, orders.c.payment_id.is_(None))
        .values(started_at=now() - 2 * ABANDONED)
    )


def end_attempt(order_id: str, payment_id: str, status: str, declined: str | None = None) -> None:
    """This payment is over. A slow look at an old payment must not erase a newer one, so it names the payment it means."""
    _changed(
        update(orders)
        .where(
            orders.c.id == order_id,
            orders.c.payment_id == payment_id,
            orders.c.status.in_(("open", "processing", "failed")),
        )
        .values(
            status=status,
            declined=declined,
            attempt=orders.c.attempt + 1,
            last_payment_id=payment_id,
            payment_id=None,
            next_action=None,
            started_at=None,
        )
    )


def mark_back(order_id: str) -> None:
    """The customer has been back from the payment page, which most providers do not open twice."""
    _changed(update(orders).where(orders.c.id == order_id).values(came_back=True))


def mark_paid(order_id: str, payment_id: str, captured: int) -> bool:
    """True for the one call that turns the order to paid. “Paid” and “to ship” are one write, so a paid order cannot be forgotten."""
    return _changed(
        update(orders)
        .where(orders.c.id == order_id, orders.c.status.in_(UNPAID), orders.c.paid_with.is_(None))
        .values(status="paid", paid_with=payment_id, captured=captured, to_ship=True, paid_at=now())
    )


def mark_processing(order_id: str) -> None:
    _changed(
        update(orders)
        .where(orders.c.id == order_id, orders.c.status.in_(("open", "failed")))
        .values(status="processing")
    )


def mark_refunded(order_id: str) -> None:
    _changed(
        update(orders).where(orders.c.id == order_id, orders.c.status.in_((*UNPAID, "paid"))).values(status="refunded")
    )


def mark_unresolved(order_id: str, payment_id: str, reason: str) -> None:
    """Nobody may pay again until a person has looked. A paid order stays paid. Send this to whoever looks after payments."""
    _changed(update(orders).where(orders.c.id == order_id, orders.c.status.in_(UNPAID)).values(status="unresolved"))
    try:
        with engine.begin() as connection:
            connection.execute(
                insert(reviews).values(order_id=order_id, payment_id=payment_id, reason=reason, created_at=now())
            )
    except IntegrityError:
        return  # Already on the list.
    log.error("For a person: %s %s %s", order_id, payment_id, reason)


def list_reviews() -> list[dict[str, Any]]:
    with engine.connect() as connection:
        return [dict(row) for row in connection.execute(select(reviews).order_by(reviews.c.created_at)).mappings()]


def to_ship() -> list[str]:
    query = select(orders.c.id).where(orders.c.to_ship, orders.c.status == "paid").order_by(orders.c.paid_at)
    with engine.connect() as connection:
        return list(connection.execute(query).scalars())


def mark_shipped(order_id: str) -> None:
    _changed(update(orders).where(orders.c.id == order_id).values(to_ship=False))


def to_settle() -> list[Order]:
    """A payment was started, and its end is not known."""
    query = select(orders).where(
        orders.c.status.in_(("open", "processing", "unresolved")), orders.c.payment_id.is_not(None)
    )
    with engine.connect() as connection:
        return [Order(**row) for row in connection.execute(query.order_by(orders.c.created_at).limit(200)).mappings()]


def start_refund(order_id: str, number: int, amount: int | None) -> tuple[dict[str, Any], bool]:
    """Writes a refund down before it is sent. The same number is the same refund, and then the second value is True.

    The order is locked by the write that comes first, so two refunds at once cannot return more than was taken.
    """
    with engine.begin() as connection:
        connection.execute(update(orders).where(orders.c.id == order_id).values(refunded=orders.c.refunded))
        known = (
            connection.execute(
                select(refunds.c.number, refunds.c.amount, refunds.c.status).where(
                    refunds.c.order_id == order_id, refunds.c.number == number
                )
            )
            .mappings()
            .first()
        )
        if known:
            return dict(known), True
        order = connection.execute(select(orders).where(orders.c.id == order_id)).mappings().first()
        if order is None or order["paid_with"] is None:
            raise ValueError("Only a paid order can be refunded")
        left = order["captured"] - order["refunded"]
        value = left if amount is None else amount
        if value <= 0 or value > left:
            raise ValueError(f"Cannot return {value}: {left} is left")
        row = {"number": number, "amount": value, "status": "started"}
        connection.execute(insert(refunds).values(order_id=order_id, **row))
        _count_refunds(connection, order_id)
    return row, False


def finish_refund(order_id: str, number: int, status: str) -> None:
    with engine.begin() as connection:
        connection.execute(
            update(refunds).where(refunds.c.order_id == order_id, refunds.c.number == number).values(status=status)
        )
        _count_refunds(connection, order_id)


def _count_refunds(connection: Any, order_id: str) -> None:
    """Everything but a refused refund counts as money that went back. An order that got all of it back is not shipped."""
    total = (
        select(func.coalesce(func.sum(refunds.c.amount), 0))
        .where(refunds.c.order_id == order_id, refunds.c.status != "failed")
        .scalar_subquery()
    )
    connection.execute(update(orders).where(orders.c.id == order_id).values(refunded=total))
    connection.execute(
        update(orders)
        .where(orders.c.id == order_id, orders.c.status.in_(("paid", "refunded")))
        .values(status=case((orders.c.refunded >= orders.c.captured, "refunded"), else_="paid"))
    )


def latest(status: str = "all", since: datetime | None = None, limit: int = 200) -> list[Order]:
    """For the pages of the staff: newest first."""
    query = select(orders).order_by(orders.c.created_at.desc()).limit(limit)
    if status != "all":
        query = query.where(orders.c.status == status)
    if since is not None:
        query = query.where(orders.c.created_at >= since)
    with engine.connect() as connection:
        return [Order(**row) for row in connection.execute(query).mappings()]
