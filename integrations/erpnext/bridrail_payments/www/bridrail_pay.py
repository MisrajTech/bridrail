import frappe

from bridrail_payments import api, till

no_cache = 1


def get_context(context):
	asked = frappe.form_dict
	doctype, name = str(asked.get("doctype") or ""), str(asked.get("name") or "")
	context.update(api.page_for(doctype, name, asked.get("token")))
	context.fields = {"doctype": doctype, "name": name, "token": asked.get("token")}
	context.back = f"/api/method/bridrail_payments.api.back?{till.link(doctype, name)}"
	context.card = asked.get("step") == "card" and context.next and context.next["type"] != "redirect"
	context.csrf = frappe.sessions.get_csrf_token() if frappe.session.user != "Guest" else ""
	context.no_header = context.no_footer = context.no_breadcrumbs = 1
	context.title = frappe._("Payment")
	return context
