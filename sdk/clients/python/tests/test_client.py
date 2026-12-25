"""The scenario every client passes, against a real gateway. `node scripts/test-clients.mjs python` starts one."""

import asyncio
import os

import pytest

from bridrail import AsyncClient, Client, PaymentError, WebhookError, verify_webhook

client = Client()
RUN = os.environ["BRIDRAIL_RUN"] + "-py"


def fails(code: str, work) -> PaymentError:
    with pytest.raises(PaymentError) as caught:
        work()
    assert caught.value.code == code
    return caught.value


def test_discovers_and_simulates():
    providers = client.list_providers(country="SA", payment_method="mada")["providers"]
    assert "moyasar" in [provider["id"] for provider in providers]
    simulation = client.simulate_payment(amount=15000, currency="SAR", reference=f"{RUN}-s", customer={"first_name": "Noura"})
    assert (simulation["accepted"], simulation["provider"], simulation["policy"]["decision"]) == (True, "mock", "allowed")


def test_takes_and_returns_a_payment():
    order = {"amount": 15000, "currency": "SAR", "reference": f"{RUN}-1", "description": "طلب رقم ١"}
    created = client.create_payment(**order)
    assert created["status"] == "requires_action" and created["next_action"]["url"].startswith("https://")
    again = client.create_payment(**order)
    assert (again["id"], again["replayed"]) == (created["id"], True)
    assert client.get_payment(payment_id=created["id"])["status"] == "succeeded"
    refund = client.refund_payment(payment_id=created["id"], amount=5000)
    assert (refund["status"], refund["amount"]) == ("succeeded", 5000)


def test_captures_part():
    held = client.create_payment(amount=15000, currency="SAR", reference=f"{RUN}-2", capture=False)
    assert client.capture_payment(payment_id=held["id"], amount=10000)["amount"] == 10000


def test_errors_say_what_happened():
    assert fails("invalid_request", lambda: client.create_payment(amount=0, currency="SAR", reference="x")).status == 400
    lost = fails("ambiguous_outcome", lambda: client.create_payment(amount=15092, currency="SAR", reference=f"{RUN}-3"))
    assert lost.outcome == "unknown" and lost.next_step
    agent = Client(key=os.environ["BRIDRAIL_AGENT_KEY"])
    assert fails("limit_exceeded", lambda: agent.create_payment(amount=99999, currency="SAR", reference=f"{RUN}-4")).status == 403
    nobody = Client("http://127.0.0.1:1")
    assert fails("gateway_unreachable", lambda: nobody.create_payment(amount=1, currency="SAR", reference="x")).outcome == "unknown"
    assert fails("gateway_unreachable", lambda: nobody.get_payment(payment_id="x")).outcome == "not_processed"
    assert os.environ["BRIDRAIL_KEY"] not in repr(client)


def test_async():
    async def run():
        async_client = AsyncClient()
        return await asyncio.gather(*(async_client.create_payment(amount=100, currency="SAR", reference=f"{RUN}-a{n}") for n in range(5)))

    assert len({payment["id"] for payment in asyncio.run(run())}) == 5


SECRET = "forwarding-secret-0123456789"
BODY = '{"id":"evt-1","type":"payment.succeeded","provider":"mock","payment":{"id":"mock:1","provider":"mock","status":"succeeded","description":"طلب"}}'
SIGNATURE = "t=1767225600,v1=64a9b17233609d67bd0789adad1cb2725e4a53622c70a46c76c8f82c2045dc8f"


def test_webhooks():
    assert verify_webhook(BODY, SIGNATURE, SECRET, now=1767225700)["type"] == "payment.succeeded"
    for body, signature, now in [(BODY + " ", SIGNATURE, 1767225700), (BODY, SIGNATURE, 1767229900), (BODY, None, 1767225700), (BODY, "t=1,v1=0", 1767225700), (BODY, SIGNATURE.replace("t=1767225600", "t=1767225601"), 1767225700)]:
        with pytest.raises(WebhookError):
            verify_webhook(body, signature, SECRET, now=now)
    with pytest.raises(ValueError):
        verify_webhook(BODY, SIGNATURE, "")
