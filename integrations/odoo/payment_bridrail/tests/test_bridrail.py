"""Against the real gateway with its practice providers, which run beside Odoo:

    node testing/run.mjs --provider moyasar -- odoo-bin -d test -i payment_bridrail --test-tags /payment_bridrail --stop-after-init
"""

import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta
from unittest import skipUnless

from odoo.exceptions import UserError
from odoo.fields import Datetime
from odoo.tests import tagged
from odoo.tools import mute_logger

from odoo.addons.payment.const import CURRENCY_MINOR_UNITS
from odoo.addons.payment.tests.http_common import PaymentHttpCommon
from odoo.addons.payment_bridrail import const
from odoo.addons.payment_bridrail.lib.bridrail import Client
from odoo.addons.payment_bridrail.models.payment_transaction import _phone

URL = os.environ.get("BRIDRAIL_URL", "")


def control(path, **data):
    request = urllib.request.Request(f"{URL}/__test/{path}", json.dumps(data).encode(), {"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        return json.loads(answer.read())


@tagged("post_install", "-at_install")
@skipUnless(URL, "Start a gateway with testing/run.mjs")
class TestBridrail(PaymentHttpCommon):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.secret = os.environ["WEBHOOK_FORWARD_SECRET"]
        cls.provider = cls._prepare_provider("bridrail", update_values={
            "bridrail_url": URL, "bridrail_key": os.environ["BRIDRAIL_KEY"], "bridrail_webhook_secret": cls.secret,
        })
        cls.currency = cls._enable_currency("SAR")
        cls.amount = 150.0
        cls.payment_method = cls.provider._get_pm_from_code("card")
        cls.payment_method_id = cls.payment_method.id
        cls.env["ir.config_parameter"].sudo().set_str("database.uuid", f"test-{time.time()}")

    def setUp(self):
        super().setUp()
        self._disable_process_patcher()
        control("reset")

    def pay(self, amount=150.0, currency=None, method=None):
        """What Odoo's payment form does when the customer presses the button."""
        self.count = getattr(self, "count", 0) + 1
        tx = self._create_transaction(
            "redirect", reference=f"T{int(time.time() * 1000)}-{self.count}", amount=amount, currency_id=(currency or self.currency).id,
            **({"payment_method_id": method.id} if method else {}),
        )  # fmt: skip
        with mute_logger("odoo.addons.payment.models.payment_transaction"):
            values = tx._get_processing_values()
        self.form = self._extract_values_from_html_form(values["redirect_form_html"]) if values.get("redirect_form_html") else {}
        return tx

    def settle(self):
        with mute_logger("odoo.addons.payment.models.payment_transaction"):
            self.env["payment.transaction"]._cron_bridrail_settle()
            self._run_processing()

    def webhook(self, event, body=None, secret=None, at=None):
        body = body if body is not None else json.dumps(event).encode()
        at = int(at or time.time())
        signature = hmac.new((secret or self.secret).encode(), f"{at}.".encode() + body, hashlib.sha256).hexdigest()
        answer = self.url_open("/payment/bridrail/webhook", data=body, headers={"content-type": "application/json", "x-bridrail-signature": f"t={at},v1={signature}"}, method="POST")
        return answer.status_code, answer.json()["result"]

    def paid(self, amount=150.0, **kwargs):
        tx = self.pay(amount, **kwargs)
        self.assertEqual((tx.state, tx.state_message), ("draft", False))
        control("customer", url=self.form["action"])
        self.settle()
        self.assertEqual(tx.state, "done")
        return tx

    def test_digits_are_the_gateways(self):
        ours = {"KWD": 3, "BHD": 3, "OMR": 3, "JOD": 3, "IQD": 3, "TND": 3, "LYD": 3, "JPY": 0}
        for name in const.SUPPORTED_CURRENCIES:
            self.assertEqual(CURRENCY_MINOR_UNITS.get(name, 2), ours.get(name, 2), name)

    def test_phone(self):
        saudi = self.env.ref("base.sa")
        for typed in ("0501234567", "+966 50 123 4567", "00966501234567", "966501234567", "٠٥٠١٢٣٤٥٦٧"):
            self.assertEqual(_phone(typed, saudi), "+966501234567")

    def test_paid_by_webhook_once(self):
        tx = self.pay()
        self.assertTrue(tx.provider_reference.startswith("moyasar:"))
        self.assertFalse(tx.bridrail_request, "the customer's details are not kept")
        sent = control("calls")["calls"][0]["body"]
        self.assertEqual((sent["amount"], sent["currency"], sent["reference"]), (15000, "SAR", tx.reference))
        event = {"id": "evt-1", "type": "payment.succeeded", "provider": "moyasar", "payment": {"id": tx.provider_reference, "reference": tx.reference, "status": "succeeded", "amount": 15000, "currency": "SAR"}}
        body = json.dumps(event).encode()
        self.assertEqual(self.webhook(event, secret="somebody-elses-secret"), (401, "not_genuine"))
        self.assertEqual(self.webhook(event, at=time.time() - 3600), (401, "not_genuine"))
        self.assertEqual(self.webhook(event), (200, "handled"))
        self._run_processing()
        self.assertNotEqual(tx.state, "done", "the webhook says paid, and the gateway knows better")
        control("customer", url=self.form["action"])
        self.assertEqual(self.webhook(event, body), (200, "duplicate"))
        self.assertEqual(self.webhook({**event, "id": "evt-2"}), (200, "handled"))
        self._run_processing()
        self.assertEqual(tx.state, "done")

    def test_customer_comes_back(self):
        tx = self.pay()
        control("customer", url=self.form["action"], do="declined")
        back = control("calls")["calls"][0]["body"]["returnUrl"]
        path = back[back.index("/payment/bridrail"):]
        self.assertEqual(self.url_open(path.replace("token=", "token=x"), allow_redirects=False).status_code, 404)
        self.assertIn(self.url_open(path, allow_redirects=False).status_code, (302, 303))
        self._run_processing()
        self.assertEqual(tx.state, "error")
        # The provider lets the customer try again on the same page.
        control("customer", url=self.form["action"])
        self.url_open(path, allow_redirects=False)
        self._run_processing()
        self.assertEqual(tx.state, "done")

    def test_three_decimals(self):
        self.provider.bridrail_provider = "tap"
        self.partner.write({"phone": "+96550000000", "country_id": self.env.ref("base.kw").id})
        tx = self.paid(1.25, currency=self._enable_currency("KWD"))
        self.assertEqual(control("calls")["calls"][0]["body"]["amount"], 1250)
        self.assertEqual(tx.amount, 1.25)

    def test_no_answer_is_never_a_second_payment(self):
        control("fault", route="create", mode="answer-lost")
        tx = self.pay()
        self.assertEqual((tx.state, tx.bridrail_doubt), ("pending", "asking"))
        self.assertIn("/payment/bridrail/return", self.form["action"], "to the page that waits")
        self.settle()
        self.assertFalse(tx.bridrail_doubt)
        creates = [call["body"] for call in control("calls")["calls"] if call["route"] == "create"]
        self.assertEqual(len(creates), 2)
        self.assertEqual(creates[0], creates[1], "the same question, to the letter")

    def test_a_forgotten_key_is_not_used_again(self):
        control("fault", route="create", mode="never-arrived")
        tx = self.pay()
        self.env.cr.execute("UPDATE payment_transaction SET create_date = %s WHERE id = %s", [Datetime.now() - timedelta(hours=30), tx.id])
        tx.invalidate_recordset()
        control("reset")
        self.settle()
        self.assertEqual((tx.bridrail_doubt, control("calls")["changes"]), ("lost", 0))
        tx.action_bridrail_release()
        self.assertEqual(tx.state, "cancel")

    def test_ambiguous(self):
        control("fault", route="create", mode="ambiguous", provider="moyasar")
        tx = self.pay()
        self.assertEqual((tx.state, tx.bridrail_doubt), ("pending", "lost"))
        control("reset")
        self.settle()
        self.assertEqual(control("calls")["changes"], 0)
        # Its webhook names the order, and that settles it. Another order's payment does not.
        other = Client(URL, os.environ["BRIDRAIL_KEY"]).create_payment(amount=15000, currency="SAR", reference="somebody-else", provider="mock")
        self.webhook({"id": "evt-3", "type": "payment.succeeded", "provider": "mock", "payment": {"id": other["id"], "reference": tx.reference}})
        self._run_processing()
        self.assertEqual((tx.state, tx.bridrail_doubt), ("pending", "lost"))
        late = Client(URL, os.environ["BRIDRAIL_KEY"]).create_payment(amount=15000, currency="SAR", reference=tx.reference, provider="mock", idempotency_key="late")
        self.webhook({"id": "evt-4", "type": "payment.succeeded", "provider": "mock", "payment": {"id": late["id"], "reference": tx.reference}})
        self._run_processing()
        self.assertEqual((tx.state, tx.bridrail_doubt, tx.provider_reference), ("done", False, late["id"]))

    def test_another_amount_is_not_this_payment(self):
        self.provider.bridrail_provider = "mock"
        tx = self.pay()
        control("fault", route="read", mode="change", **{"with": {"amount": 100}})
        with mute_logger("odoo.addons.payment.models.payment_transaction"):
            self.settle()
        self.assertEqual(tx.state, "error")

    def test_arabic(self):
        self.env["res.lang"]._activate_lang("ar_001")
        self.env["ir.module.module"].search([("name", "=", "payment_bridrail")])._update_translations(["ar_001"])
        arabic = self.provider.with_context(lang="ar_001")
        self.assertEqual(arabic.fields_get(["bridrail_key"])["bridrail_key"]["string"], "مفتاح البوابة")
        self.assertEqual(arabic.env._("No money moved."), "لم ينتقل أي مبلغ.")

    def test_refused(self):
        self.provider.bridrail_provider = "mock"
        tx = self.pay(700.91)
        self.assertEqual((tx.state, tx.bridrail_doubt), ("error", False))

    def test_pay_later_is_taken_at_once(self):
        self.provider.bridrail_provider = "tabby"
        self.partner.write({"zip": "12271", "city": "Riyadh", "street": "King Fahd Road", "phone": "0501234567", "email": "noura@example.com", "country_id": self.env.ref("base.sa").id})
        tx = self.pay()
        control("customer", url=self.form["action"])
        control("fault", route="capture", mode="answer-lost")
        self.settle()
        self.assertEqual(tx.state, "pending")
        self.settle()
        self.assertEqual(tx.state, "done")

    def test_capture_later(self):
        self.provider.write({"bridrail_provider": "mock", "capture_manually": True})
        tx = self.pay()
        self.settle()
        self.assertEqual(tx.state, "authorized")
        tx.action_capture() if tx.provider_id.support_manual_capture == "full_only" else None
        self._run_processing()
        self.assertEqual(tx.state, "done")

    def test_refunds(self):
        tx = self.paid()
        first = tx._refund(50)
        self._run_processing()
        self.assertEqual((first.state, first.amount), ("done", -50))
        control("reset")
        control("fault", route="refund", mode="answer-lost")
        second = tx._refund(20)
        self.assertEqual((second.state, second.bridrail_doubt), ("pending", "asking"))
        third = tx._refund(10)
        self.assertEqual(third.state, "error", "nothing else is returned meanwhile")
        self.settle()
        self.assertEqual((second.state, second.bridrail_doubt), ("done", False))
        self.assertEqual(len({call["key"] for call in control("calls")["calls"] if call["route"] == "refund"}), 1)
        payment = Client(URL, os.environ["BRIDRAIL_KEY"]).get_payment(payment_id=tx.provider_reference)
        self.assertEqual(payment["amount_refunded"], 7000, "50 and 20, once each")

    def test_refund_that_is_refused_later(self):
        tx = self.paid()
        control("fault", route="refund", mode="change", **{"with": {"status": "pending"}})
        refund = tx._refund(30)
        self._run_processing()
        self.assertEqual(refund.state, "pending")
        self.webhook({"id": "evt-5", "type": "refund.failed", "provider": "moyasar", "refund": {"id": refund.provider_reference, "paymentId": tx.provider_reference, "status": "failed", "amount": 3000, "currency": "SAR"}})
        self._run_processing()
        self.assertEqual(refund.state, "error")

    def test_refund_in_the_dashboard(self):
        tx = self.paid()
        self.webhook({"id": "evt-6", "type": "refund.succeeded", "provider": "moyasar", "refund": {"id": "moyasar:re_9", "paymentId": tx.provider_reference, "status": "succeeded", "amount": 4000, "currency": "SAR"}})
        self.settle()
        self.assertFalse(tx.child_transaction_ids, "it may be one of ours that is still being written")
        self.env.cr.execute("UPDATE bridrail_event SET create_date = %s", [Datetime.now() - timedelta(minutes=11)])
        self.env.invalidate_all()
        self.settle()
        self.assertEqual((tx.child_transaction_ids.amount, tx.child_transaction_ids.state), (-40, "done"))

    def test_card_form_in_the_shop(self):
        control("fault", route="create", mode="change", **{"with": {"nextAction": {"type": "widget", "scriptUrl": "https://pay.example/w.js", "integrity": "sha384-x", "brands": "MADA VISA"}}})
        self.pay()
        address = self.form["action"].split("?")[0]  # A browser replaces the query with the fields.
        page = self.url_open(address[address.index("/payment/"):] + "?" + urllib.parse.urlencode(self.form["inputs"]))
        self.assertIn('data-brands="MADA VISA"', page.text)

    def test_check_button_and_secrets(self):
        self.assertEqual(self.provider.action_bridrail_check()["params"]["type"], "success")
        self.provider.is_live = True
        self.assertEqual(self.provider.action_bridrail_check()["params"]["type"], "warning")
        with self.assertRaises(UserError):
            tx = self.pay()
            tx.with_context(payment_safe_write=True).bridrail_doubt = "asking"
            tx.action_bridrail_release()
        self.assertNotIn(self.secret, json.dumps(self.provider.with_user(self.portal_user).sudo(False).read(["name"]) if self.provider.with_user(self.portal_user).has_access("read") else []))
