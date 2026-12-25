from odoo import fields, models

from odoo.addons.payment_bridrail import const
from odoo.addons.payment_bridrail.lib.bridrail import Client, PaymentError


class PaymentProvider(models.Model):
    _inherit = "payment.provider"

    code = fields.Selection(
        selection_add=[("bridrail", "Bridrail")], ondelete={"bridrail": "set default"}
    )
    bridrail_url = fields.Char(
        string="Gateway address",
        help="For example http://127.0.0.1:8080. Keep the gateway on a private network.",
        required_if_provider="bridrail",
        copy=False,
        groups="base.group_system",
    )
    bridrail_key = fields.Char(
        string="Gateway key",
        help="GATEWAY_API_KEY of the gateway.",
        required_if_provider="bridrail",
        copy=False,
        groups="base.group_system",
    )
    bridrail_webhook_secret = fields.Char(
        string="Webhook secret",
        help="WEBHOOK_FORWARD_SECRET of the gateway. Its WEBHOOK_FORWARD_URL is the address of this"
        " Odoo, followed by /payment/bridrail/webhook",
        required_if_provider="bridrail",
        copy=False,
        groups="base.group_system",
    )
    bridrail_provider = fields.Char(
        string="Provider", help="For example tap. Empty: the gateway chooses.", copy=False
    )

    def _compute_feature_support_fields(self):
        super()._compute_feature_support_fields()
        self.filtered(lambda p: p.code == "bridrail").update({
            "support_manual_capture": "full_only",
            "support_refund": "partial",
        })

    def _get_supported_currencies(self):
        currencies = super()._get_supported_currencies()
        if self.code == "bridrail":
            currencies = currencies.filtered(lambda c: c.name in const.SUPPORTED_CURRENCIES)
        return currencies

    def _get_default_payment_method_codes(self):
        self.ensure_one()
        if self.code != "bridrail":
            return super()._get_default_payment_method_codes()
        return const.DEFAULT_PAYMENT_METHOD_CODES

    def _bridrail_client(self):
        self.ensure_one()
        provider = self.sudo()
        return Client(provider.bridrail_url, provider.bridrail_key, timeout=25)

    def action_bridrail_check(self):
        """Ask the gateway whether it is there, and whether it means the same by "live" as Odoo does."""
        self.ensure_one()
        try:
            found = self._bridrail_client().check_configuration()
            ready = [p["provider"] for p in found["providers"] if p["ready"]]
            same = (found["environment"] == "production") == self.is_live
            kind = "success" if ready and same else "warning"
            message = self.env._(
                "The gateway answers. Environment: %(environment)s. Ready: %(ready)s.",
                environment=found["environment"],
                ready=", ".join(ready) or "-",
            )
            if not same:
                message += " " + self.env._(
                    "This provider is set to the other mode in Odoo. Make them the same."
                )
        except (PaymentError, ValueError) as error:
            kind, message = "danger", str(error)
        return {
            "type": "ir.actions.client",
            "tag": "display_notification",
            "params": {"type": kind, "message": message, "sticky": kind != "success"},
        }
