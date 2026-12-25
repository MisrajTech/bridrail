"""The money rules, for documents in Frappe.

An attempt is a "Bridrail Payment". It is written and committed before anybody is asked, and its name is the key. When
nobody knows whether money moved, it is Lost and nothing new is started. Only the gateway's answer counts: a customer
who comes back and a webhook are both just a reason to ask. Paid and booked is one database transaction.
"""

import json
from datetime import timedelta
from decimal import Decimal

import frappe
from frappe import _
from frappe.utils import get_datetime, get_url, now_datetime
from frappe.utils.synchronization import filelock

from bridrail_payments.lib.bridrail import Client, PaymentError

DIGITS = {
	**dict.fromkeys("SAR AED QAR EGP TRY LBP SYP YER ILS MAD DZD IRR USD EUR GBP CHF INR PKR".split(), 2),
	**dict.fromkeys("KWD BHD OMR JOD IQD TND LYD".split(), 3),
	"JPY": 0,
}
MAX_ATTEMPTS = 20
# How long a payment page is taken to be open.
REUSE = timedelta(minutes=10)
# The gateway remembers a finished key for 24 hours. An hour less, so that clocks may differ.
KEY_LIVES = timedelta(hours=23)
SILENT = {"gateway_unreachable", "invalid_answer", "idempotency_in_progress"}
DOUBTFUL = {"Lost", "Asking", "Processing", "Wrong"}


def to_minor(amount, currency):
	"""150.0 SAR is 15000, 1.25 KWD is 1250. More decimals than the currency has are refused."""
	if currency not in DIGITS:
		frappe.throw(_("{0} is not a currency the gateway knows").format(currency))
	scaled = Decimal(str(amount)).scaleb(DIGITS[currency])
	if scaled != scaled.to_integral_value():
		frappe.throw(_("{0} {1} has more decimals than the currency").format(amount, currency))
	return int(scaled)


def to_major(minor, currency):
	return Decimal(int(minor)).scaleb(-DIGITS[currency])


def client():
	settings = frappe.get_cached_doc("Bridrail Settings")
	return Client(settings.gateway_url, settings.get_password("gateway_key"), timeout=25)


def amount_of_payment_request(doc):
	"""What is still to be paid, in the currency the customer was asked in."""
	return doc.grand_total, doc.currency, doc.docstatus != 1 or doc.status in ("Paid", "Cancelled")


def _price(doctype, docname):
	"""The amount comes from the document, never from the link: anybody can write a link."""
	path = (frappe.get_hooks("bridrail_amount") or {}).get(doctype)
	if not path:
		frappe.throw(_("{0} cannot be paid through Bridrail").format(doctype))
	amount, currency, done = frappe.get_attr(path[-1] if isinstance(path, list) else path)(frappe.get_doc(doctype, docname))
	return to_minor(amount, currency), currency, done


def _locked(doctype, docname):
	return filelock(f"bridrail-{frappe.scrub(doctype)}-{frappe.scrub(docname)}", timeout=8)


def _attempts(doctype, docname, kind="Payment"):
	names = frappe.get_all("Bridrail Payment", {"reference_doctype": doctype, "reference_name": docname, "kind": kind}, order_by="attempt", pluck="name")
	return [frappe.get_doc("Bridrail Payment", name) for name in names]


def _keep(attempt, **values):
	"""Written and committed at once: what comes next may fail, and this must not be forgotten."""
	attempt.db_set(values, notify=False)
	frappe.db.commit()


def _state(attempts):
	states = {attempt.status for attempt in attempts}
	if "Paid" in states:
		return "paid"
	if states & DOUBTFUL:
		return "checking"
	return "open" if attempts and attempts[-1].status == "Open" else "failed" if attempts else "new"


def pay(doctype, docname, details=None):
	"""The customer presses the button. Returns {"state", "next"}."""
	with _locked(doctype, docname):
		attempts = _look(doctype, docname)
		amount, currency, done = _price(doctype, docname)
		state = _state(attempts)
		if done or state in ("paid", "checking"):
			return {"state": "checking" if state == "checking" else "paid" if done or state == "paid" else state}
		last = attempts[-1] if attempts else None
		if last and last.status == "Open" and last.next_action and (int(last.amount), last.currency) == (amount, currency) and now_datetime() - get_datetime(last.creation) < REUSE:
			return {"state": "open", "next": json.loads(last.next_action)}
		if len(attempts) >= MAX_ATTEMPTS:
			return {"state": "failed", "reason": "too_many_attempts"}
		number = len(attempts) + 1
		reference = f"{frappe.get_cached_doc('Bridrail Settings').reference_prefix}{docname}"
		attempt = frappe.new_doc("Bridrail Payment")
		attempt.update({
			"kind": "Payment", "idempotency_key": f"{reference}-{number}", "attempt": number, "reference": reference,
			"reference_doctype": doctype, "reference_name": docname, "amount": amount, "currency": currency, "status": "Asking",
		})
		attempt.request = json.dumps({**(details or {}), "amount": amount, "currency": currency, "reference": reference, "idempotency_key": attempt.idempotency_key})
		attempt.insert(ignore_permissions=True)
		frappe.db.commit()
		_ask(attempt)
		if attempt.status == "Open" and not attempt.next_action:
			attempts = _look(doctype, docname)
			return {"state": _state(attempts)}
		if attempt.status == "Open":
			return {"state": "open", "next": json.loads(attempt.next_action)}
		return {"state": "failed", "reason": attempt.reason} if attempt.status == "Closed" else {"state": "checking"}


def settle(doctype, docname, hint=None):
	with _locked(doctype, docname):
		return _state(_look(doctype, docname, hint))


def _ask(attempt):
	"""Sends the request of an attempt, the first time or again: the same key and content never make a second payment."""
	try:
		payment = client().create_payment(**json.loads(attempt.request))
	except PaymentError as error:
		status = "Asking" if error.code in SILENT else "Lost" if error.outcome == "unknown" or error.code == "idempotency_conflict" else "Closed"
		_keep(attempt, status=status, reason=f"{error.code}: {error}"[:500], provider=error.details.get("provider") or attempt.provider, **({} if status == "Asking" else {"request": None}))
		if status == "Lost":
			_tell(attempt, _("Nobody knows whether this became a payment. Look for the reference {0} in the provider's dashboard.").format(attempt.reference))
		return
	fresh = now_datetime() - get_datetime(attempt.creation) < REUSE
	_keep(attempt, status="Open", payment_id=payment["id"], provider=payment["provider"], reason=None, request=None, next_action=json.dumps(payment["next_action"]) if fresh and payment.get("next_action") else None)


def _look(doctype, docname, hint=None):
	"""Brings every attempt up to date with what the gateway says now."""
	attempts = _attempts(doctype, docname)
	gateway = client()
	for attempt in attempts:
		if attempt.status == "Asking" and attempt.request:
			if now_datetime() - get_datetime(attempt.creation) > KEY_LIVES:
				# The gateway has forgotten the key, so the same request could now make a second payment.
				_keep(attempt, status="Lost", request=None)
			else:
				_ask(attempt)
		if attempt.status == "Lost" and attempt.provider:
			# Finding nothing proves nothing: the request may still be on its way.
			try:
				found = gateway.find_payment(provider=attempt.provider, reference=attempt.reference).get("payment")
			except PaymentError:
				found = None
			if found and found["id"] not in {other.payment_id for other in attempts}:
				_keep(attempt, status="Open", payment_id=found["id"])
		if attempt.status in ("Open", "Processing") and attempt.payment_id:
			try:
				_apply(attempt, gateway.get_payment(payment_id=attempt.payment_id), attempts, gateway)
			except PaymentError as error:
				frappe.logger("bridrail").info(f"{attempt.name}: the gateway could not say: {error.code}")
	if hint and hint not in {attempt.payment_id for attempt in attempts} | {attempt.transaction_id for attempt in attempts}:
		payment = gateway.get_payment(payment_id=hint)
		money = payment.get("transaction_id") or payment["id"]
		reference = f"{frappe.get_cached_doc('Bridrail Settings').reference_prefix}{docname}"
		# Only a payment that names this document may count for it.
		if payment.get("reference") == reference and money not in {attempt.transaction_id for attempt in attempts}:
			attempt = next((one for one in attempts if one.status == "Lost"), None)
			if not attempt:
				number = len(attempts) + 1
				attempt = frappe.new_doc("Bridrail Payment")
				attempt.update({"kind": "Payment", "idempotency_key": f"{reference}-{number}", "attempt": number, "reference": reference, "reference_doctype": doctype, "reference_name": docname, "amount": payment.get("amount") or 0, "currency": payment.get("currency"), "status": "Open"})
				attempt.insert(ignore_permissions=True)
				attempts.append(attempt)
			_keep(attempt, status="Open", payment_id=payment["id"], provider=payment["provider"])
			_apply(attempt, payment, attempts, gateway)
	return attempts


def _apply(attempt, payment, attempts, gateway):
	amount, currency, done = _price(attempt.reference_doctype, attempt.reference_name)
	fits = (payment.get("amount"), payment.get("currency")) == (amount, currency)
	already = done or any(other.status == "Paid" for other in attempts if other.name != attempt.name)
	if payment["status"] == "authorized":
		# Pay-later providers only reserve. Take the money if it is still needed, and let go of it otherwise.
		take = fits and not already
		payment = getattr(gateway, "capture_payment" if take else "void_payment")(payment_id=payment["id"], idempotency_key=f"{attempt.name}-{'capture' if take else 'void'}")
	status = payment["status"]
	taken = status in ("succeeded", "partially_refunded")
	new = (
		"Again" if taken and already
		else "Paid" if status == "succeeded" and fits
		else "Wrong" if taken or status == "refunded"
		else "Processing" if status in ("processing", "authorized", "unknown")
		else "Closed" if status in ("failed", "canceled", "expired", "voided")
		else "Open"
	)
	values = {"status": new, "transaction_id": payment.get("transaction_id") or attempt.transaction_id}
	if new == "Closed":
		values["reason"] = (payment.get("failure") or {}).get("reason") or status
	if new == "Paid":
		_book(attempt, values)
	elif new != attempt.status:
		_keep(attempt, **values)
		if new == "Again":
			_tell(attempt, _("The customer paid a second time. Refund this payment."))
		if new == "Wrong":
			_tell(attempt, _("This payment does not match the document: it is {0}, {1} {2}.").format(status, payment.get("amount"), payment.get("currency")))


def _book(attempt, values):
	"""One database transaction: the attempt is paid, and the Payment Entry stands. Both, or neither."""
	user = frappe.session.user
	frappe.db.commit()
	try:
		# A webhook arrives as a guest, and a guest may not write into the books.
		frappe.set_user("Administrator")
		attempt.db_set(values, notify=False)
		document = frappe.get_doc(attempt.reference_doctype, attempt.reference_name)
		document.flags.ignore_permissions = True
		document.run_method("on_payment_authorized", "Completed")
		entry = frappe.db.get_value("Payment Entry", {"reference_no": attempt.reference_name, "docstatus": 1}, "name", order_by="creation desc") if frappe.db.table_exists("Payment Entry") else None
		if entry:
			attempt.db_set("payment_entry", entry, notify=False)
		frappe.db.commit()
	except Exception:
		frappe.db.rollback()
		attempt.reload()
		raise
	finally:
		frappe.set_user(user)


def _tell(attempt, text):
	attempt.add_comment("Comment", text)
	frappe.log_error(title=f"Bridrail: {attempt.name}", message=text)
	frappe.db.commit()


# Refunds


def refund(payment, amount, reason=None):
	"""Returns money. The refund has a record and a key of its own, written first."""
	paid = frappe.get_doc("Bridrail Payment", payment)
	with _locked(paid.reference_doctype, paid.reference_name):
		paid.reload()
		if paid.kind != "Payment" or paid.status not in ("Paid", "Again"):
			frappe.throw(_("Only a payment that was taken can be refunded"))
		minor = to_minor(amount, paid.currency)
		refunds = [one for one in _attempts(paid.reference_doctype, paid.reference_name, "Refund") if one.refund_of == paid.name]
		again = None
		for one in refunds:
			# Whoever asked was told "no answer", and it has been confirmed since. Asking again would return the money twice.
			if int(one.amount) == minor and one.confirmed_later and one.status in ("Pending", "Succeeded"):
				_keep(one, confirmed_later=0)
				frappe.throw(_("Refund {0} has gone through in the meantime, and nothing new was sent. For another refund of the same amount, ask once more").format(one.name))
			fresh = now_datetime() - get_datetime(one.creation) < KEY_LIVES
			if one.status == "Lost" or (one.status == "Asking" and (int(one.amount) != minor or not fresh)):
				frappe.throw(_("Refund {0} has no answer yet. Look it up in the provider's dashboard before you return any more money").format(one.name))
			if one.status == "Asking":
				again = one
		given = sum(int(one.amount) for one in refunds if one.status in ("Pending", "Succeeded"))
		if minor < 1 or given + minor > int(paid.amount):
			frappe.throw(_("That is more than what is left of the payment"))
		record = again
		if not record:
			number = len(_attempts(paid.reference_doctype, paid.reference_name, "Refund")) + 1
			record = frappe.new_doc("Bridrail Payment")
			record.update({"kind": "Refund", "idempotency_key": f"{paid.reference}-refund-{number}", "attempt": number, "reference": paid.reference, "reference_doctype": paid.reference_doctype, "reference_name": paid.reference_name, "amount": minor, "currency": paid.currency, "status": "Asking", "refund_of": paid.name, "provider": paid.provider, "reason": (reason or "")[:200]})
			record.insert(ignore_permissions=True)
			frappe.db.commit()
		_send_refund(record, paid, later=False)
		return record


def _send_refund(record, paid, later=True):
	try:
		answer = client().refund_payment(payment_id=paid.payment_id, amount=int(record.amount), currency=record.currency, idempotency_key=record.name, **({"reason": record.reason} if record.reason else {}))
	except PaymentError as error:
		status = "Asking" if error.code in SILENT else "Lost" if error.outcome == "unknown" else "Failed"
		_keep(record, status=status, note=f"{error.code}: {error}"[:500])
		if status == "Lost":
			_tell(record, _("The provider did not confirm this refund. Look it up in its dashboard before you return any more money."))
		return
	_refund_is(record, answer, later)


def _refund_is(record, answer, later=True):
	status = {"succeeded": "Succeeded", "pending": "Pending", "failed": "Failed"}.get(answer["status"], "Lost")
	if record.status in ("Succeeded", "Failed") or (record.status == status and record.payment_id):
		return  # Webhooks arrive out of order: what is final stays.
	_keep(record, status=status, payment_id=answer["id"], note=None, confirmed_later=int(later and record.status in ("Asking", "Lost")))
	if status == "Failed":
		_tell(record, _("The provider refused this refund. The customer has not received it."))
	if status == "Succeeded" and not record.journal_entry:
		_draft_entry(record)


def _draft_entry(record):
	"""The mirror of the Payment Entry, as a draft: whether it belongs to a credit note is for the accountant to say."""
	paid = frappe.get_doc("Bridrail Payment", record.refund_of)
	if not paid.payment_entry:
		return
	entry = frappe.get_doc("Payment Entry", paid.payment_entry)
	company_currency = frappe.get_cached_value("Company", entry.company, "default_currency")
	if not entry.paid_from_account_currency == entry.paid_to_account_currency == company_currency == record.currency:
		record.add_comment("Comment", _("This refund is in another currency than the books. Enter it by hand."))
		frappe.db.commit()
		return
	user = frappe.session.user
	try:
		frappe.set_user("Administrator")
		value = float(to_major(record.amount, record.currency))
		journal = frappe.new_doc("Journal Entry")
		journal.update({"voucher_type": "Bank Entry", "company": entry.company, "posting_date": frappe.utils.today(), "cheque_no": record.name, "cheque_date": frappe.utils.today(), "user_remark": f"Refund {record.payment_id} of {paid.payment_id}"})
		journal.append("accounts", {"account": entry.paid_from, "party_type": entry.party_type, "party": entry.party, "debit_in_account_currency": value})
		journal.append("accounts", {"account": entry.paid_to, "credit_in_account_currency": value})
		journal.insert(ignore_permissions=True)
		record.db_set("journal_entry", journal.name, notify=False)
		frappe.db.commit()
	except Exception:
		# The money is back with the customer whatever the books say.
		frappe.db.rollback()
		_tell(record, _("The refund went through, but its journal entry could not be drafted. Enter it by hand."))
	finally:
		frappe.set_user(user)


def settle_refund(record):
	paid = frappe.get_doc("Bridrail Payment", record.refund_of)
	with _locked(record.reference_doctype, record.reference_name):
		record.reload()
		fresh = now_datetime() - get_datetime(record.creation) < KEY_LIVES
		if record.status == "Asking" and fresh:
			_send_refund(record, paid)
		elif record.status == "Asking":
			_keep(record, status="Lost")
		if record.status == "Pending" and record.payment_id:
			try:
				_refund_is(record, client().get_refund(payment_id=paid.payment_id, refund_id=record.payment_id))
			except PaymentError as error:
				frappe.logger("bridrail").info(f"{record.name}: the gateway could not say: {error.code}")


def release(name):
	"""A person looked in the provider's dashboard and found that no money moved."""
	record = frappe.get_doc("Bridrail Payment", name)
	with _locked(record.reference_doctype, record.reference_name):
		record.reload()
		if record.status != "Lost":
			frappe.throw(_("Only an attempt that is Lost can be released"))
		record.add_comment("Comment", _("{0} checked the provider's dashboard: no money moved.").format(frappe.session.user))
		_keep(record, status="Closed" if record.kind == "Payment" else "Failed")


def settle_open():
	"""Every five minutes, over whatever is still open."""
	settings = frappe.get_cached_doc("Bridrail Settings")
	if not settings.gateway_url:
		return
	since = now_datetime() - timedelta(days=7)
	for row in frappe.get_all("Bridrail Payment", {"status": ("in", ("Asking", "Open", "Processing", "Lost", "Pending")), "creation": (">", since)}, ["name", "kind", "reference_doctype", "reference_name"], order_by="modified", limit=50):
		try:
			if row.kind == "Payment":
				settle(row.reference_doctype, row.reference_name)
			else:
				settle_refund(frappe.get_doc("Bridrail Payment", row.name))
			frappe.db.set_value("Bridrail Payment", row.name, "modified", now_datetime(), update_modified=False)
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			frappe.log_error(title=f"Bridrail: {row.name}")


def details(doctype, docname, payer):
	"""What providers want to know beyond the amount. Nothing here decides anything."""
	back = get_url(f"/api/method/bridrail_payments.api.back?{link(doctype, docname)}")
	names = (payer.get("payer_name") or "").split()
	language = (frappe.local.lang or "en")[:2]
	request = {"return_url": back, "cancel_url": back, "description": (payer.get("description") or docname)[:500], "locale": language if language in ("ar", "tr") else "en"}
	provider = frappe.get_cached_doc("Bridrail Settings").provider
	if provider:
		request["provider"] = provider
	customer = {"first_name": names[0] if names else None, "last_name": " ".join(names[1:]) or None, "email": payer.get("payer_email"), "phone": payer.get("payer_phone")}
	request["customer"] = {name: value for name, value in customer.items() if value}
	return request


def link(doctype, docname):
	from urllib.parse import urlencode

	return urlencode({"doctype": doctype, "name": docname, "token": token(doctype, docname)})


def token(doctype, docname):
	import hashlib
	import hmac

	secret = frappe.get_cached_doc("Bridrail Settings").get_password("webhook_secret")
	return hmac.new(secret.encode(), f"link:{doctype}:{docname}".encode(), hashlib.sha256).hexdigest()
