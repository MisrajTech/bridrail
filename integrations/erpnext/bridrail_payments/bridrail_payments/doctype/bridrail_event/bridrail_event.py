from frappe.model.document import Document


class BridrailEvent(Document):
	"""A webhook that was handled, so that it is handled once."""

	@staticmethod
	def clear_old_logs(days=30):
		import frappe
		from frappe.query_builder import Interval
		from frappe.query_builder.functions import Now

		table = frappe.qb.DocType("Bridrail Event")
		frappe.db.delete(table, filters=(table.creation < (Now() - Interval(days=days))))
