import logging

from markupsafe import Markup
from psycopg2 import IntegrityError
from werkzeug.exceptions import NotFound

from odoo import http
from odoo.http import request
from odoo.tools import mute_logger

from odoo.addons.payment import utils as payment_utils
from odoo.addons.payment_bridrail.lib.bridrail import WebhookError, verify_webhook

_logger = logging.getLogger(__name__)


class BridrailController(http.Controller):
    _return_url = "/payment/bridrail/return"
    _card_url = "/payment/bridrail/card"
    _webhook_url = "/payment/bridrail/webhook"

    # Some providers send the customer back with a POST from their own page.
    @http.route(_return_url, type="http", auth="public", methods=["GET", "POST"], csrf=False)
    def bridrail_return(self, **data):
        """The customer is back. That proves nothing, so ask."""
        self._asked_transaction(data)._record({"hint": None})
        return request.redirect("/payment/status")

    @http.route(_card_url, type="http", auth="public", methods=["GET"])
    def bridrail_card(self, **data):
        """The provider's own card form, for the one that has no page. Card data goes from there to the provider."""
        tx = self._asked_transaction(data)
        action = tx.bridrail_card
        if not action or action["type"] != "widget" or action.get("form"):
            return request.redirect("/payment/status")
        integrity = Markup(' integrity="%s" crossorigin="anonymous"') % action["integrity"] if action.get("integrity") else ""
        return request.make_response(Markup(
            '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>%s</title>'
            '<form class="paymentWidgets" action="%s" data-brands="%s"></form><script src="%s"%s></script>'
        ) % (tx.company_id.name, tx._bridrail_url(self._return_url), action.get("brands") or "", action["script_url"], integrity),
            headers=[("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")])  # fmt: skip

    def _asked_transaction(self, data):
        """The link carries a token that only this customer was given."""
        tx = request.env["payment.transaction"].sudo().browse(int(data["tx"]) if str(data.get("tx", "")).isdigit() else 0).exists()
        if not tx or tx.provider_code != "bridrail" or not payment_utils.check_access_token(data.get("token", ""), tx.reference):
            raise NotFound()
        return tx

    @http.route(_webhook_url, type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def bridrail_webhook(self):
        body = request.httprequest.get_data()  # The raw bytes: a parsed body has another signature.
        signature = request.httprequest.headers.get("X-Bridrail-Signature")
        event = provider = None
        for provider in request.env["payment.provider"].sudo().search([("code", "=", "bridrail"), ("bridrail_webhook_secret", "!=", False)]):
            try:
                event = verify_webhook(body, signature, provider.bridrail_webhook_secret)
                break
            except (WebhookError, ValueError):
                continue
        if not event:
            return request.make_json_response({"result": "not_genuine"}, status=401)
        try:
            # Written together with what it causes, so an event whose work fails is worked on again.
            with request.env.cr.savepoint(), mute_logger("odoo.sql_db"):
                kept = request.env["bridrail.event"].sudo().create({"provider_id": provider.id, "event_id": event["id"]})
                kept.flush_recordset()
        except IntegrityError:
            return request.make_json_response({"result": "duplicate"})

        Transaction = request.env["payment.transaction"].sudo()
        refund, payment = event.get("refund"), event.get("payment")
        if refund:
            tx = Transaction.search([("provider_code", "=", "bridrail"), ("provider_reference", "=", refund["id"])], limit=1)
            if tx:
                tx._record({"reference": tx.reference, "refund": refund})
            else:
                kept.refund = refund
        elif payment and payment.get("reference"):
            tx = Transaction.search([("provider_code", "=", "bridrail"), ("reference", "=", payment["reference"])], limit=1)
            if tx:
                tx._record({"hint": payment["id"]})
        return request.make_json_response({"result": "handled"})
