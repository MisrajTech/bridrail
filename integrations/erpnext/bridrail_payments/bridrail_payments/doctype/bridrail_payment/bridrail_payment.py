import frappe
from frappe import _
from frappe.model.document import Document


class BridrailPayment(Document):
	"""One attempt to pay, or one refund. Only the money rules in till.py write here."""

	def on_trash(self):
		frappe.throw(_("This record says where money went, and cannot be deleted"))
