import re

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import get_url

from bridrail_payments import till


class BridrailSettings(Document):
	"""The payment gateway controller that Payment Request, and whatever else uses the Payments app, talks to."""

	supported_currencies = tuple(till.DIGITS)

	def validate(self):
		if not re.match(r"https?://", self.gateway_url or ""):
			frappe.throw(_("The gateway address starts with http:// or https://"))
		if len(self.get_password("webhook_secret", raise_exception=False) or self.webhook_secret or "") < 16:
			frappe.throw(_("The webhook secret must have at least 16 characters"))
		if not re.fullmatch(r"[A-Za-z0-9_-]{1,20}", self.reference_prefix or ""):
			frappe.throw(_("The prefix takes 1 to 20 letters, digits, - and _"))
		from payments.utils import create_payment_gateway

		create_payment_gateway("Bridrail")
		frappe.utils.call_hook_method("payment_gateway_enabled", gateway="Bridrail")

	def validate_transaction_currency(self, currency):
		if currency not in self.supported_currencies:
			frappe.throw(_("Please choose another payment method. The gateway does not know the currency {0}").format(currency))

	def get_payment_url(self, **kwargs):
		"""An address of our own, which may wait in a mailbox for days. The provider is asked when the customer pays.

		Whatever amount the caller names is ignored: this method can be reached by anybody through the Payments app.
		"""
		doctype, name = kwargs.get("reference_doctype"), kwargs.get("reference_docname")
		till._price(doctype, name)
		return get_url(f"/bridrail-pay?{till.link(doctype, name)}")

	@frappe.whitelist()
	def test_connection(self):
		frappe.only_for("System Manager")
		found = till.client().check_configuration()
		return {"environment": found["environment"], "ready": [one["provider"] for one in found["providers"] if one["ready"]]}
