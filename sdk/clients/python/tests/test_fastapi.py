import hashlib
import hmac
import time

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from examples.fastapi_app import app, orders


def test_checkout_and_webhook(monkeypatch):
    secret = "forwarding-secret-0123456789"
    monkeypatch.setenv("WEBHOOK_FORWARD_SECRET", secret)
    shop = TestClient(app, follow_redirects=False)
    answer = shop.post("/orders/1001/pay")
    assert answer.status_code == 303 and answer.headers["location"].startswith("https://")
    reference, order = next(iter(orders.items()))
    body = '{"id":"evt-1","type":"payment.succeeded","provider":"mock","payment":{"id":"%s","provider":"mock","status":"succeeded"}}' % order["payment_id"]
    now = str(int(time.time()))
    signature = f"t={now},v1=" + hmac.new(secret.encode(), f"{now}.{body}".encode(), hashlib.sha256).hexdigest()
    assert shop.post("/webhooks/payments", content=body, headers={"x-bridrail-signature": signature + "0"}).status_code == 401
    assert not order["paid"]
    assert shop.post("/webhooks/payments", content=body, headers={"x-bridrail-signature": signature}).status_code == 200
    assert orders[reference]["paid"]
