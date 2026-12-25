"""The whole life of an order, against a gateway of its own that only knows the practice provider "mock".

    npm test --prefix gateway

It takes no money and contacts nobody. The last two digits of an amount choose what happens: 01 declines, 92 never
answers, and anything else is paid.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from typing import Any

import pytest
# @if fastapi
from fastapi.testclient import TestClient

os.environ["DATABASE_URL"] = "sqlite://"

from app import checkout, jobs, orders, staff
from app.main import app

client = TestClient(app, base_url="https://shop.example", follow_redirects=False)
# @else
from django.test import Client

from shop import checkout, jobs, orders, staff

pytestmark = pytest.mark.django_db(transaction=True)
client = Client()
# @end
SECRET = os.environ["WEBHOOK_FORWARD_SECRET"]


def new_order(amount: int = __AMOUNT__) -> str:
    return orders.create(amount, "__TEST_CURRENCY__", {"items": [{"name": "Test item", "quantity": 1, "unit_amount": amount}]})


def get(path: str) -> Any:
    return client.get(f"/api/{path}")


def post(path: str, body: dict[str, Any]) -> Any:
    # @if fastapi
    return client.post(f"/api/{path}", json=body)
    # @else
    return client.post(f"/api/{path}", json.dumps(body), content_type="application/json")
    # @end


def pay(order_id: str, **more: Any) -> Any:
    return post(
        "checkout/pay", {"order": order_id, "method": checkout.settings["methods"][0]["id"], "locale": "en", **more}
    )


def found(order_id: str) -> orders.Order:
    order = orders.find(order_id)
    assert order is not None
    return order


def shipped() -> list[str]:
    sent: list[str] = []
    jobs.ship_paid_orders(sent.append)
    return sent


@pytest.fixture(autouse=True)
def practice(monkeypatch: pytest.MonkeyPatch) -> None:
    """The practice provider only has cards."""
    monkeypatch.setitem(checkout.settings, "methods", [{"id": "card", "includes": []}])
    monkeypatch.setitem(checkout.settings, "country", "__TEST_COUNTRY__")


def test_pay_come_back_and_ship_once() -> None:
    order_id = new_order()
    session = get(f"checkout/session?order={order_id}").json()
    assert (session["status"], session["order"]["amount"], session["testMode"]) == ("open", __AMOUNT__, True)
    answer = pay(order_id, amount=__AMOUNT__).json()
    assert answer["next"]["type"] == "redirect"
    back = get(f"checkout/return?order={order_id}")
    assert (back.status_code, back.headers["location"]) == (303, f"https://shop.example/orders/{order_id}")
    assert (found(order_id).status, found(order_id).captured) == ("paid", __AMOUNT__)

    def down(_: str) -> None:
        raise RuntimeError("warehouse down")

    jobs.ship_paid_orders(down)
    assert shipped() == [order_id], "it stayed on the list"
    assert shipped() == [], "and is shipped once"
    assert pay(order_id).json() == {"status": "paid"}, "a paid order cannot be paid again"


def test_the_amount_comes_from_the_order() -> None:
    order_id = new_order()
    assert pay(order_id, amount=1).status_code == 409
    assert found(order_id).started_at is None


def test_an_open_page_is_used_again() -> None:
    order_id = new_order()
    order = orders.claim_attempt(order_id, "card", "en")
    assert order is not None
    assert orders.claim_attempt(order_id, "card", "en") is None, "somebody else is starting it"
    assert pay(order_id).status_code == 409


def test_a_lost_answer() -> None:
    order_id = new_order(__LOST__)
    assert pay(order_id).json() == {"status": "unresolved"}
    assert pay(order_id).json() == {"status": "unresolved"}, "nobody may pay again"
    assert found(order_id).attempt == 1
    assert shipped() == []
    assert len([review for review in orders.list_reviews() if review["order_id"] == order_id]) == 1


def test_a_declined_card_can_be_tried_again() -> None:
    order_id = new_order(__DECLINED__)
    pay(order_id)
    get(f"checkout/return?order={order_id}")
    order = found(order_id)
    assert (order.status, order.attempt, order.payment_id) == ("failed", 2, None)
    assert pay(order_id).json()["status"] == "open"


def test_webhooks() -> None:
    order_id = new_order()
    pay(order_id)
    event = {
        "id": "event-1",
        "type": "payment.succeeded",
        "provider": "mock",
        "payment": {"id": found(order_id).payment_id},
    }
    body = json.dumps(event, indent=3).encode()  # Spaces that a parser would not give back.

    def deliver(secret: str) -> int:
        now = int(time.time())
        signature = hmac.new(secret.encode(), f"{now}.".encode() + body, hashlib.sha256).hexdigest()
        # @if fastapi
        headers = {"content-type": "application/json", "x-bridrail-signature": f"t={now},v1={signature}"}
        return client.post("/api/checkout/webhook", content=body, headers=headers).status_code
        # @else
        headers = {"x-bridrail-signature": f"t={now},v1={signature}"}
        return client.post("/api/checkout/webhook", body, content_type="application/json", headers=headers).status_code
        # @end

    assert deliver("somebody-elses-secret") == 401
    assert found(order_id).status == "open"
    assert [deliver(SECRET), deliver(SECRET)] == [204, 204]
    assert found(order_id).status == "paid"
    assert shipped() == [order_id]


def test_another_amount_goes_to_a_person() -> None:
    order_id = new_order()
    payment = checkout.gateway.create_payment(amount=100, currency="__TEST_CURRENCY__", reference=order_id)
    checkout.settle(order_id, checkout.gateway.get_payment(payment_id=payment["id"]))
    assert found(order_id).status == "unresolved"
    assert shipped() == []


def test_refunds_are_sent_once_and_never_exceed_what_was_taken() -> None:
    order_id = new_order()
    with pytest.raises(ValueError, match="Only a paid order"):
        checkout.refund(order_id, 1)
    pay(order_id)
    get(f"checkout/return?order={order_id}")
    assert checkout.refund(order_id, 1, 1000) == {"number": 1, "amount": 1000, "status": "succeeded"}
    assert checkout.refund(order_id, 1, 1000)["status"] == "succeeded"
    assert found(order_id).refunded == 1000
    with pytest.raises(ValueError, match="is left"):
        checkout.refund(order_id, 2, __AMOUNT__)
    checkout.refund(order_id, 2)
    assert found(order_id).status == "refunded"
    assert shipped() == [], "a refunded order is not shipped"


def test_the_staff_pages_are_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    order_id = new_order()
    assert get("staff/orders").status_code == 403
    monkeypatch.setattr(staff, "is_staff", lambda request: True)
    rows = get("staff/orders?filter=open&period=today").json()["orders"]
    assert order_id in [row["reference"] for row in rows]
    assert get("staff/orders?filter=nonsense").status_code == 400
