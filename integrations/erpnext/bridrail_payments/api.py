import hmac
import json

import frappe
from frappe import _
from frappe.utils import get_url
from frappe.utils.synchronization import LockTimeoutError

from bridrail_payments import till
from bridrail_payments.lib.bridrail import PaymentError, WebhookError, verify_webhook


def _asked(doctype, name, token):
	"""The link carries a token that only the person who got it knows."""
	if not hmac.compare_digest(till.token(str(doctype), str(name)), str(token or "")):
		frappe.throw(_("There is nothing to pay here"), frappe.DoesNotExistError)


def _go(url):
	frappe.local.response["type"] = "redirect"
	frappe.local.response["location"] = url


@frappe.whitelist(allow_guest=True, methods=["POST"])
def start(doctype: str, name: str, token: str, **kwargs):
	"""The button on the payment page. A POST, so that a mail scanner that opens links starts nothing."""
	_asked(doctype, name, token)
	page = get_url(f"/bridrail-pay?{till.link(doctype, name)}")
	payer = {}
	if doctype == "Payment Request":
		request = frappe.db.get_value(doctype, name, ["email_to", "party_type", "party", "subject", "phone_number"], as_dict=True)
		payer = {"payer_email": request.email_to, "payer_name": request.party, "description": request.subject, "payer_phone": request.phone_number}
		if request.party_type == "Customer":
			known = frappe.db.get_value("Customer", request.party, ["customer_name", "mobile_no"], as_dict=True) or frappe._dict()
			payer.update(payer_name=known.customer_name or request.party, payer_phone=request.phone_number or known.mobile_no)
	try:
		answer = till.pay(doctype, name, till.details(doctype, name, payer))
	except LockTimeoutError:
		return _go(page)
	action = answer.get("next") or {}
	if answer["state"] == "open" and action.get("type") == "redirect":
		return _go(action["url"])
	return _go(f"{page}&step=card" if answer["state"] == "open" else page)


@frappe.whitelist(allow_guest=True, methods=["GET", "POST"])
def back(doctype: str, name: str, token: str, **kwargs):
	"""The customer is back. That proves nothing, so ask."""
	_asked(doctype, name, token)
	try:
		till.settle(doctype, name)
	except (LockTimeoutError, PaymentError):
		pass  # The page says that it is being checked, and the timer goes on asking.
	_go(get_url(f"/bridrail-pay?{till.link(doctype, name)}"))


@frappe.whitelist(allow_guest=True, methods=["POST"])
def webhook(**kwargs):
	body = frappe.request.get_data()  # The raw bytes: a parsed body has another signature.
	secret = frappe.get_cached_doc("Bridrail Settings").get_password("webhook_secret", raise_exception=False) or ""
	try:
		event = verify_webhook(body, frappe.request.headers.get("X-Bridrail-Signature"), secret)
	except (WebhookError, ValueError):
		return _answer(401, "not_genuine")
	if frappe.db.exists("Bridrail Event", event["id"][:140]):
		return _answer(200, "duplicate")
	payment, refund = event.get("payment"), event.get("refund")
	prefix = frappe.get_cached_doc("Bridrail Settings").reference_prefix
	result = "not_ours"
	try:
		if refund:
			known = frappe.db.get_value("Bridrail Payment", {"kind": "Refund", "payment_id": refund["id"]})
			paid = frappe.db.get_value("Bridrail Payment", {"kind": "Payment", "payment_id": refund.get("payment_id")})
			if not known and paid:
				# One that was never confirmed, and this is most likely its answer.
				known = frappe.db.get_value("Bridrail Payment", {"kind": "Refund", "refund_of": paid, "status": ("in", ("Lost", "Asking")), "amount": refund.get("amount")})
			if known:
				record = frappe.get_doc("Bridrail Payment", known)
				with till._locked(record.reference_doctype, record.reference_name):
					record.reload()
					till._refund_is(record, refund)
				result = "handled"
			elif paid:
				till._tell(frappe.get_doc("Bridrail Payment", paid), _("The provider reports refund {0} ({1}), which was not made here.").format(refund["id"], refund["status"]))
				result = "handled"
		elif payment and str(payment.get("reference", "")).startswith(prefix):
			name = payment["reference"][len(prefix):]
			doctype = frappe.db.get_value("Bridrail Payment", {"reference": payment["reference"]}, "reference_doctype")
			if doctype and frappe.db.exists(doctype, name):
				till.settle(doctype, name, payment["id"])
				result = "handled"
	except (LockTimeoutError, PaymentError):
		# Not kept as handled, so the next delivery is worked on.
		frappe.db.rollback()
		return _answer(503, "try_again")
	# Kept only now, so that an event whose work failed is worked on again.
	frappe.get_doc({"doctype": "Bridrail Event", "event_id": event["id"][:140], "event_type": event["type"]}).insert(ignore_permissions=True, ignore_if_duplicate=True)
	return _answer(200, result)


def _answer(status, word):
	frappe.local.response["http_status_code"] = status
	return word


def _accountant():
	frappe.only_for(("Accounts Manager", "System Manager"))


@frappe.whitelist(methods=["POST"])
def refund(payment: str, amount: float | str, reason: str | None = None):
	_accountant()
	record = till.refund(payment, amount, reason)
	return {"name": record.name, "status": record.status, "journal_entry": record.journal_entry, "note": record.note}


@frappe.whitelist(methods=["POST"])
def check(payment: str):
	_accountant()
	record = frappe.get_doc("Bridrail Payment", payment)
	if record.kind == "Refund":
		till.settle_refund(record)
	else:
		till.settle(record.reference_doctype, record.reference_name)
	return frappe.db.get_value("Bridrail Payment", payment, "status")


@frappe.whitelist(methods=["POST"])
def release(payment: str):
	_accountant()
	till.release(payment)


def page_for(doctype, name, token):
	"""What the payment page shows."""
	_asked(doctype, name, token)
	amount, currency, done = till._price(doctype, name)
	attempts = till._attempts(doctype, name)
	state = till._state(attempts)
	last = attempts[-1] if attempts else None
	return {
		"state": "paid" if state == "paid" else "checking" if state == "checking" else "closed" if done else state,
		"amount": f"{till.to_major(amount, currency)} {currency}",
		"next": json.loads(last.next_action) if last and last.status == "Open" and last.next_action else None,
	}
