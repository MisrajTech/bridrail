"""Three sides of every payment, next to each other: what we wrote down, what the provider says now, and the books."""

import frappe
from frappe import _
from frappe.utils import add_days, flt

from bridrail_payments import till
from bridrail_payments.lib.bridrail import PaymentError

MAX_ROWS = 500


def execute(filters=None):
	filters = frappe._dict(filters or {})
	columns = [
		{"fieldname": "creation", "label": _("Date"), "fieldtype": "Datetime", "width": 150},
		{"fieldname": "name", "label": _("Payment"), "fieldtype": "Link", "options": "Bridrail Payment", "width": 210},
		{"fieldname": "document", "label": _("Document"), "fieldtype": "Data", "width": 170},
		{"fieldname": "provider", "label": _("Provider"), "fieldtype": "Data", "width": 90},
		{"fieldname": "currency", "label": _("Currency"), "fieldtype": "Data", "width": 70},
		{"fieldname": "recorded", "label": _("We recorded"), "fieldtype": "Data", "width": 110},
		{"fieldname": "refunded", "label": _("Refunded"), "fieldtype": "Data", "width": 100},
		{"fieldname": "booked", "label": _("In the books"), "fieldtype": "Data", "width": 110},
		{"fieldname": "payment_entry", "label": _("Payment Entry"), "fieldtype": "Link", "options": "Payment Entry", "width": 160},
		{"fieldname": "result", "label": _("Result"), "fieldtype": "Data", "width": 110},
		{"fieldname": "difference", "label": _("What to look at"), "fieldtype": "Data", "width": 420},
	]
	records = frappe.get_all("Bridrail Payment", {
		"kind": "Payment", "status": ("in", ("Paid", "Again", "Lost", "Wrong", "Processing", "Asking")),
		"creation": ("between", (filters.from_date, add_days(filters.to_date, 1))),
	}, ["*"], order_by="creation", limit=MAX_ROWS + 1)  # fmt: skip
	message = _("Only the first {0} payments are shown. Choose a shorter period.").format(MAX_ROWS) if len(records) > MAX_ROWS else None
	records = records[:MAX_ROWS]
	said = _ask([record for record in records if record.status in ("Paid", "Again") and record.payment_id])
	rows = [_row(record, said.get(record.payment_id)) for record in records]
	if filters.only_problems:
		rows = [row for row in rows if row["result"] != "matched"]
	return columns, rows, message


def _refunds(record):
	return sum(int(amount) for amount in frappe.get_all("Bridrail Payment", {"refund_of": record.name, "status": "Succeeded"}, pluck="amount"))


def _ask(records):
	"""Fifty at a time. A gateway that is away makes the rows unresolved, and never matched."""
	said = {}
	for start in range(0, len(records), 50):
		part = records[start : start + 50]
		asked = []
		for record in part:
			given = _refunds(record)
			status = "succeeded" if not given else "partially_refunded" if given < int(record.amount) else "refunded"
			asked.append({"payment_id": record.payment_id, "amount": int(record.amount), "currency": record.currency, "status": status})
		try:
			answer = till.client().reconcile_payments(payments=asked)
			said.update({result["payment_id"]: result for result in answer["results"]})
		except PaymentError as error:
			said.update({record.payment_id: {"result": "unresolved", "differences": [], "problem": {"message": str(error)}} for record in part})
	return said


def _row(record, answer):
	problems = []
	result = "matched"
	if record.status not in ("Paid", "Again"):
		result = "unresolved"
		problems.append(_("Attempt is {0}: {1}").format(_(record.status), record.reason or record.note or "-"))
	elif not answer or answer["result"] == "unresolved":
		result = "unresolved"
		problems.append(_("The provider could not say: {0}").format((((answer or {}).get("problem")) or {}).get("message", "-")))
	for difference in (answer or {}).get("differences", []):
		result = "mismatched"
		problems.append(_("{0}: we have {1}, the provider has {2}").format(difference["field"], difference.get("recorded"), difference.get("provider")))
	booked = None
	if record.status == "Again":
		result = "mismatched"
		problems.append(_("Paid a second time: to be refunded"))
	elif record.status == "Paid":
		entry = record.payment_entry and frappe.db.get_value("Payment Entry", record.payment_entry, ["docstatus", "received_amount", "paid_to_account_currency", "base_received_amount"], as_dict=True)
		expected = till.to_major(record.amount, record.currency)
		if not entry or entry.docstatus != 1:
			result = "mismatched"
			problems.append(_("No Payment Entry stands for it"))
		else:
			booked = flt(entry.received_amount)
			if entry.paid_to_account_currency == record.currency and flt(expected, 3) != flt(entry.received_amount, 3):
				result = "mismatched"
				problems.append(_("The books have {0}").format(entry.received_amount))
	return {
		"creation": record.creation, "name": record.name, "document": record.reference_name, "provider": record.provider, "currency": record.currency,
		"recorded": str(till.to_major(record.amount, record.currency)), "refunded": str(till.to_major(_refunds(record), record.currency)),
		"booked": booked, "payment_entry": record.payment_entry, "result": result, "difference": "; ".join(problems),
	}  # fmt: skip
