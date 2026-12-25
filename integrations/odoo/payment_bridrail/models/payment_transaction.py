import logging
from datetime import timedelta

from odoo import api, fields, models
from odoo.exceptions import UserError, ValidationError
from odoo.tools import urls

from odoo.addons.payment import utils as payment_utils
from odoo.addons.payment_bridrail import const
from odoo.addons.payment_bridrail.controllers.main import BridrailController
from odoo.addons.payment_bridrail.lib.bridrail import PaymentError

_logger = logging.getLogger(__name__)


class PaymentTransaction(models.Model):
    """The money rules, in Odoo's terms.

    An attempt is a transaction, and its reference is the key: Odoo makes a new one each time the customer pays. If a
    request is rolled back and repeated, it carries the same key, and the gateway returns the first result. Whatever
    arrives from outside is only a reason to ask the gateway: `_apply_updates` never believes a payload.
    """

    _inherit = "payment.transaction"

    bridrail_request = fields.Json(copy=False, groups="base.group_system")
    # The provider's own card form, for the one that has no page. Nothing in it is secret.
    bridrail_card = fields.Json(copy=False, groups="base.group_system")
    bridrail_doubt = fields.Selection(
        selection=[
            ("asking", "No answer yet: the same question is asked again"),
            ("lost", "Nobody knows: look in the provider's dashboard"),
        ],
        string="Unresolved",
        copy=False,
        readonly=True,
        index="btree_not_null",
    )

    # === PAYING === #

    def _get_specific_rendering_values(self, processing_values):
        if self.provider_code != "bridrail":
            return super()._get_specific_rendering_values(processing_values)

        back = self._bridrail_url(BridrailController._return_url)
        self.bridrail_request = self._bridrail_prepare_payment(back)
        payment = self._bridrail_send_payment()
        if not payment:
            # Refused for certain: Odoo shows the message. In doubt: the page that waits, and never another payment.
            return {} if self.state == "error" else self._bridrail_form(back)

        action = payment.get("next_action")
        if not action:
            return self._bridrail_form(back)
        if action["type"] == "redirect":
            return self._bridrail_form(action["url"])
        if action["type"] == "form":
            return {"api_url": action["url"], "http_method": "post", "url_params": action["fields"]}
        self.sudo().bridrail_card = action
        return self._bridrail_form(self._bridrail_url(BridrailController._card_url))

    def _bridrail_url(self, route):
        token = payment_utils.generate_access_token(self.reference, env=self.env)
        return f"{urls.urljoin(self.get_base_url(), route)}?tx={self.id}&token={token}"

    @api.model
    def _bridrail_form(self, url):
        return {
            "api_url": url,
            "http_method": "get",
            "url_params": payment_utils.extract_url_params(url),
        }

    def _bridrail_prepare_payment(self, back):
        first_name, last_name = payment_utils.split_partner_name(self.partner_name or "")
        country = self.partner_country_id.code
        address = {
            "line1": self.partner_address, "city": self.partner_city, "postal_code": self.partner_zip,
            "state": self.partner_state_id.name, "country": country,
        }  # fmt: skip
        amount = payment_utils.to_minor_currency_units(self.amount, self.currency_id)
        request = {
            "amount": amount,
            "currency": self.currency_id.name,
            "reference": self.reference,
            "idempotency_key": payment_utils.generate_idempotency_key(self, scope="payment"),
            "provider": self.provider_id.bridrail_provider,
            "payment_method": const.PAYMENT_METHODS_MAPPING.get(self.payment_method_code),
            "return_url": back,
            "cancel_url": back,
            "description": f"{self.company_id.name}: {self.reference}"[:500],
            "locale": {"ar": "ar", "tr": "tr"}.get((self.partner_lang or "")[:2], "en"),
            "customer": _full({
                "first_name": first_name, "last_name": last_name, "email": self.partner_email,
                "phone": _phone(self.partner_phone, self.partner_country_id),
                "registered_at": fields.Date.to_string(self.partner_id.create_date.date()),
                "paid_orders": self.env["payment.transaction"].sudo().search_count(
                    [("partner_id", "=", self.partner_id.id), ("state", "=", "done"), ("operation", "!=", "refund")]
                ),
            }),
            "billing": _full(address),
            "shipping": _full(address),
            "items": [{"name": self.reference, "quantity": 1, "unit_amount": amount, "category": "Invoice"}],
        }  # fmt: skip
        request = _full(request)
        if self.provider_id.capture_manually:
            request["capture"] = False
        return request

    def _bridrail_send_payment(self):
        """Send the stored request, the first time or again. Returns the payment, or None after noting why not."""
        try:
            payment = self.provider_id._bridrail_client().create_payment(**self.sudo().bridrail_request)
        except PaymentError as error:
            if self._bridrail_note_doubt(error):
                self._set_pending(
                    state_message=self.env._(
                        "Your payment is being checked. Please do not pay again."
                    )
                )
            else:
                self.sudo().write({"bridrail_doubt": False, "bridrail_request": False})
                # The customer reads the state message. The reason is for the shop.
                _logger.warning("%s was not started: %s", self.reference, _words(error))
                self._log_message_on_linked_documents(self.env._(
                    "%(reference)s was not started, and no money moved: %(reason)s",
                    reference=self.reference, reason=_words(error),
                ))  # fmt: skip
                self._set_error(
                    self.env._("The payment was declined. Nothing was taken.")
                    if error.code == "declined"
                    else self.env._("The payment could not be started. Nothing was taken.")
                )
            return None
        # The request holds the customer's details, and was only kept to repeat the question.
        self.sudo().write({
            "provider_reference": payment["id"],
            "bridrail_doubt": False,
            "bridrail_request": False,
        })
        return payment

    def _bridrail_note_doubt(self, error):
        """True when the money may have moved. Nothing new may be sent then, only the same request again."""
        if error.code in const.SILENT:
            doubt = "asking"
        elif error.outcome == "unknown" or error.code == "idempotency_conflict":
            doubt = "lost"
        else:
            return False
        if self.bridrail_doubt != doubt:
            self.sudo().write({"bridrail_doubt": doubt})
            if doubt == "lost":
                self._log_message_on_linked_documents(self.env._(
                    "Nobody knows whether %(reference)s went through (%(code)s). Look for this reference in the"
                    " provider's dashboard before you take or return any more money.",
                    reference=self.reference, code=error.code,
                ))  # fmt: skip
        return True

    # === CAPTURE, VOID, REFUND === #

    def _send_capture_request(self):
        if self.provider_code != "bridrail":
            return super()._send_capture_request()
        return self._bridrail_change("capture_payment", "capture")

    def _send_void_request(self):
        if self.provider_code != "bridrail":
            return super()._send_void_request()
        return self._bridrail_change("void_payment", "void")

    def _send_refund_request(self):
        if self.provider_code != "bridrail":
            return super()._send_refund_request()
        for other in self.source_transaction_id.child_transaction_ids - self:
            if other.operation == "refund" and other.bridrail_doubt:
                raise ValidationError(self.env._(
                    "Refund %s has no answer yet. Look it up before you return any more money.", other.reference
                ))  # fmt: skip
        return self._bridrail_change("refund_payment", "refund")

    def _bridrail_change(self, operation, name):
        """The change has a transaction of its own, and that transaction's key."""
        request = {
            "payment_id": self.source_transaction_id.provider_reference,
            "idempotency_key": payment_utils.generate_idempotency_key(self, scope=name),
        }
        if name != "void":
            request.update(
                amount=payment_utils.to_minor_currency_units(abs(self.amount), self.currency_id),
                currency=self.currency_id.name,
            )
        tx = self.with_context(payment_safe_write=True)  # A repeat after a rollback has the same key.
        tx.sudo().bridrail_request = {"operation": operation, "input": request}
        tx._bridrail_send_change()

    def _bridrail_send_change(self):
        request = self.sudo().bridrail_request
        try:
            answer = getattr(self.provider_id._bridrail_client(), request["operation"])(**request["input"])
        except PaymentError as error:
            if not self._bridrail_note_doubt(error):
                self.sudo().write({"bridrail_doubt": False, "bridrail_request": False})
                raise ValidationError(_words(error)) from error
            self._set_pending(state_message=self.env._("The provider has not confirmed this yet."))
            return
        self.sudo().write({"bridrail_doubt": False, "bridrail_request": False})
        kind = "refund" if request["operation"] == "refund_payment" else "change"
        self._record({"reference": self.reference, kind: answer})

    # === HEARING BACK === #

    def _apply_updates(self, payment_data):
        if self.provider_code != "bridrail":
            return super()._apply_updates(payment_data)
        # Only what this server asked for itself may speak. Webhooks and customers leave a hint at most.
        if self.operation == "refund":
            return self._bridrail_apply_refund(payment_data.get("refund"))
        if self.source_transaction_id:  # A capture or a void.
            return self._bridrail_apply_payment(payment_data, payment_data.get("change"))
        if self.state == "done":
            return None
        return self._bridrail_apply_payment(payment_data, self._bridrail_ask(payment_data.get("hint")))

    def _bridrail_apply_payment(self, payment_data, payment):
        if not payment:
            return
        amount = payment_utils.to_minor_currency_units(self.amount, self.currency_id)
        fits = payment.get("amount") == amount and payment.get("currency") == self.currency_id.name
        if payment["status"] == "authorized" and fits and not self.provider_id.capture_manually and not self.source_transaction_id:
            # Pay-later providers always reserve first.
            try:
                payment = self.provider_id._bridrail_client().capture_payment(
                    payment_id=payment["id"],
                    idempotency_key=payment_utils.generate_idempotency_key(self, scope="capture"),
                )
            except PaymentError as error:
                _logger.warning("%s: the capture is still to do: %s", self.reference, error.code)
                self._set_pending()
                return
        payment_data["checked"] = {"amount": payment.get("amount"), "currency": payment.get("currency")}
        status = payment["status"]
        if status == "succeeded" or (status == "partially_refunded" and self.state != "done"):
            # Late money is still money: an order that was given up meanwhile hears of it.
            self._set_done(extra_allowed_states=("cancel",))
        elif status == "authorized":
            self._set_authorized()
        elif status in ("canceled", "voided"):
            self._set_canceled()
        elif status in ("failed", "expired"):
            self._set_error(self.env._("The payment was declined. Nothing was taken."))
        elif status in ("processing", "unknown"):
            self._set_pending()
        # requires_action: the customer is still on the page.

    def _bridrail_ask(self, hint=None):
        """What the gateway says now, or None when it cannot say."""
        client = self.provider_id._bridrail_client()
        if not self.provider_reference and self.bridrail_doubt == "asking":
            if self.create_date < fields.Datetime.now() - timedelta(hours=const.KEY_LIVES_HOURS):
                # The gateway has forgotten the key, so the same request could now make a second payment.
                self.sudo().write({"bridrail_doubt": "lost", "bridrail_request": False})
            elif not self._bridrail_send_payment():
                return None
        try:
            if self.provider_reference:
                return client.get_payment(payment_id=self.provider_reference)
            found = client.get_payment(payment_id=hint) if hint else None
            if not found and self.bridrail_doubt == "lost" and self.provider_id.bridrail_provider:
                # Finding nothing proves nothing: the request may still be on its way.
                found = client.find_payment(
                    provider=self.provider_id.bridrail_provider, reference=self.reference
                ).get("payment")
            # Another order's payment counts for nothing here.
            if not found or found.get("reference") != self.reference:
                return None
        except PaymentError as error:
            _logger.info("%s: the gateway could not say: %s", self.reference, error.code)
            return None
        self.sudo().write({
            "provider_reference": found["id"], "bridrail_doubt": False, "bridrail_request": False,
        })  # fmt: skip
        return found

    def _bridrail_apply_refund(self, refund):
        if not refund:
            return
        self.sudo().write({
            "provider_reference": refund["id"], "bridrail_doubt": False, "bridrail_request": False,
        })  # fmt: skip
        if refund["status"] == "succeeded":
            self._set_done()
        elif refund["status"] == "failed":
            # Some providers accept a refund and refuse it days later.
            self._set_error(
                self.env._("The provider refused this refund. The customer has not received it."),
                extra_allowed_states=("done",),
            )
        else:
            self._set_pending()

    def _extract_amount_data(self, payment_data):
        if self.provider_code != "bridrail":
            return super()._extract_amount_data(payment_data)
        checked = payment_data.get("refund") or payment_data.get("checked")
        if not checked:  # Nothing new was learned.
            return None
        return {
            "amount": payment_utils.to_major_currency_units(checked.get("amount") or 0, self.currency_id),
            "currency_code": checked.get("currency"),
        }

    # === THE TIMER, AND THE PEOPLE === #

    @api.model
    def _cron_bridrail_settle(self):
        """Ask about whatever is still open: customers who never came back, and answers that never arrived."""
        now = fields.Datetime.now()
        open_txs = self.sudo().search([
            ("provider_code", "=", "bridrail"),
            ("state", "in", ("draft", "pending")),
            ("create_date", ">", now - timedelta(days=7)),
            "|", ("provider_reference", "!=", False), ("bridrail_doubt", "!=", False),
        ], order="write_date", limit=100)  # fmt: skip
        for tx in open_txs:
            if not tx.source_transaction_id:
                tx._record({"reference": tx.reference})
                continue
            locked = tx.try_lock_for_update().with_context(payment_safe_write=True)
            if not locked:
                continue
            fresh = tx.create_date > now - timedelta(hours=const.KEY_LIVES_HOURS)
            if tx.bridrail_doubt == "asking" and fresh:
                try:
                    locked._bridrail_send_change()
                except ValidationError as error:
                    locked._set_error(str(error))
            elif tx.bridrail_doubt == "asking":
                locked.sudo().write({"bridrail_doubt": "lost", "bridrail_request": False})
            elif tx.operation == "refund" and tx.provider_reference:
                try:
                    refund = tx.provider_id._bridrail_client().get_refund(
                        payment_id=tx.source_transaction_id.provider_reference, refund_id=tx.provider_reference
                    )
                    tx._record({"reference": tx.reference, "refund": refund})
                except PaymentError as error:
                    _logger.info("%s: the gateway could not say: %s", tx.reference, error.code)
        self._bridrail_adopt_refunds(now)

    @api.model
    def _bridrail_adopt_refunds(self, now):
        """Refunds that somebody made in the provider's dashboard. By now ours are all written down."""
        events = self.env["bridrail.event"].sudo().search([
            ("refund", "!=", False), ("create_date", "<", now - timedelta(minutes=10)),
        ])  # fmt: skip
        for event in events:
            refund = event.refund
            event.refund = False
            source = self.sudo().search([
                ("provider_code", "=", "bridrail"), ("provider_reference", "=", refund.get("payment_id")),
                ("operation", "!=", "refund"),
            ], limit=1)  # fmt: skip
            known = self.sudo().search_count([("provider_reference", "=", refund["id"])])
            if source and not known and refund.get("amount"):
                amount = payment_utils.to_major_currency_units(refund["amount"], source.currency_id)
                tx = source._create_child_transaction(amount, is_refund=True, provider_reference=refund["id"])
                tx._record({"reference": tx.reference, "refund": refund})

    def action_bridrail_release(self):
        """A person looked in the provider's dashboard and found that no money moved."""
        for tx in self.filtered("bridrail_doubt"):
            if tx.bridrail_doubt != "lost":
                raise UserError(self.env._("The same question is still being asked. Wait for its answer."))
            tx._log_message_on_linked_documents(self.env._(
                "%(user)s checked the provider's dashboard: no money moved for %(reference)s.",
                user=self.env.user.name, reference=tx.reference,
            ))  # fmt: skip
            safe = tx.with_context(payment_safe_write=True)
            safe.sudo().bridrail_doubt = False
            safe._set_canceled(self.env._("No money moved."))


def _full(values):
    """Without what Odoo leaves empty. A zero is a value, and stays."""
    return {name: value for name, value in values.items() if value or (value == 0 and value is not False)}


def _words(error):
    return f"{error} ({error.code})"


def _phone(typed, country):
    """Customers type 0501234567. Providers want +966501234567."""
    digits = "".join(str(int(char)) if char.isdigit() else char for char in typed or "" if char.isdigit() or char == "+")
    code = str(country.phone_code or "")
    if not digits or digits.startswith("+") or not code:
        return digits
    if digits.startswith("00"):
        return f"+{digits[2:]}"
    if digits.startswith(code) and len(digits) > 10:
        return f"+{digits}"
    return f"+{code}{digits.lstrip('0')}"
