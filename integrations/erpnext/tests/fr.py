"""Looks into a Frappe site on this machine for live.test.mjs: python fr.py <what> [json], from the sites directory."""

import json
import os
import sys

import frappe

frappe.init(site=os.environ["FR_SITE"])
frappe.connect()
frappe.set_user("Administrator")
frappe.flags.mute_emails = True
what, given = sys.argv[1], json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}


def setup():
	from frappe.desk.page.setup_wizard.setup_wizard import setup_complete

	if not frappe.db.a_row_exists("Company"):
		setup_complete({"currency": "SAR", "full_name": "Test", "company_name": "Lab Trading", "timezone": "Asia/Riyadh", "company_abbr": "LT", "industry": "Manufacturing", "country": "Saudi Arabia", "fy_start_date": "2026-01-01", "fy_end_date": "2026-12-31", "language": "english", "company_tagline": "Testing", "email": "test@example.com", "password": "test", "chart_of_accounts": "Standard"})
	settings = frappe.get_doc("Bridrail Settings")
	settings.update({"gateway_url": given["url"], "gateway_key": given["key"], "webhook_secret": given["secret"], "reference_prefix": given["prefix"], "provider": given.get("provider") or ""})
	settings.save()
	company = frappe.get_all("Company", pluck="name")[0]
	account = frappe.db.get_value("Account", {"company": company, "account_name": "Provider clearing"}) or frappe.get_doc({"doctype": "Account", "account_name": "Provider clearing", "company": company, "account_type": "Bank", "parent_account": frappe.db.get_value("Account", {"company": company, "account_type": "Bank", "is_group": 1})}).insert().name
	if not frappe.db.exists("Payment Gateway Account", {"payment_gateway": "Bridrail"}):
		frappe.get_doc({"doctype": "Payment Gateway Account", "payment_gateway": "Bridrail", "payment_account": account, "currency": "SAR", "is_default": 1, "company": company}).insert()
	if not frappe.db.exists("Customer", "Noura"):
		frappe.get_doc({"doctype": "Customer", "customer_name": "Noura", "customer_type": "Individual", "mobile_no": "+966501234567"}).insert()
	if not frappe.db.exists("Item", "Dates"):
		frappe.get_doc({"doctype": "Item", "item_code": "Dates", "item_group": frappe.get_all("Item Group", {"is_group": 0}, pluck="name")[0], "stock_uom": "Nos", "is_stock_item": 0}).insert()
	return {"company": company, "frappe": frappe.__version__, "erpnext": frappe.get_attr("erpnext.__version__")}


def request():
	"""An invoice, and the request for its payment, whose link goes to the customer."""
	from erpnext.accounts.doctype.payment_request.payment_request import make_payment_request

	invoice = frappe.get_doc({"doctype": "Sales Invoice", "customer": "Noura", "currency": "SAR", "items": [{"item_code": "Dates", "qty": 1, "rate": given["amount"]}]})
	invoice.insert()
	invoice.submit()
	made = make_payment_request(dt="Sales Invoice", dn=invoice.name, recipient_id="noura@example.com", submit_doc=1, mute_email=1, return_doc=1)
	made.set_payment_request_url()  # What on_submit does when it sends the mail.
	return {"invoice": invoice.name, "name": made.name, "url": made.payment_url}


def look():
	doc = frappe.get_doc("Payment Request", given["name"])
	rows = frappe.get_all("Bridrail Payment", {"reference_name": doc.name}, ["*"], order_by="kind, attempt")
	entries = frappe.get_all("Payment Entry", {"reference_no": doc.name, "docstatus": 1}, ["name", "received_amount"])
	return {
		"status": doc.status, "outstanding": frappe.db.get_value("Sales Invoice", doc.reference_name, "outstanding_amount"),
		"entries": [entry.received_amount for entry in entries], "attempts": [row.status for row in rows if row.kind == "Payment"], "refunds": [row.status for row in rows if row.kind == "Refund"],
		"names": [row.name for row in rows], "kept": [bool(row.request) for row in rows], "payment": next((row.payment_id for row in rows if row.kind == "Payment"), None), "amount": rows[0].amount if rows else None,
		"journals": [frappe.get_doc("Journal Entry", row.journal_entry).total_debit for row in rows if row.journal_entry], "linked": [bool(row.payment_entry) for row in rows if row.kind == "Payment"],
	}


def refund():
	from bridrail_payments import api

	return api.refund(given["payment"], given["amount"], "damaged")


def timer():
	from bridrail_payments import till

	till.settle_open()
	return {}


def release():
	from bridrail_payments import api

	api.release(given["payment"])
	return {}


def age():
	frappe.db.set_value("Bridrail Payment", given["payment"], "creation", frappe.utils.add_to_date(None, hours=-30), update_modified=False)
	return {}


def report():
	from bridrail_payments.bridrail_payments.report.bridrail_reconciliation.bridrail_reconciliation import execute

	_, rows, message = execute({"from_date": frappe.utils.add_days(None, -2), "to_date": frappe.utils.today(), "only_problems": given.get("only_problems")})
	return {"rows": {row["name"]: [row["result"], row["difference"], row["refunded"]] for row in rows}, "message": message}


def forge():
	"""What anybody may ask of the Payments app: a link for one riyal."""
	url = frappe.get_doc("Bridrail Settings").get_payment_url(amount=1, reference_doctype="Payment Request", reference_docname=given["name"])
	try:
		frappe.get_doc("Bridrail Settings").get_payment_url(amount=1, reference_doctype="Sales Invoice", reference_docname=given["invoice"])
		other = "accepted"
	except frappe.ValidationError:
		other = "refused"
	return {"url": url, "other": other}


answer = globals()[what]()
frappe.db.commit()
print("\n" + json.dumps(answer, default=str))
