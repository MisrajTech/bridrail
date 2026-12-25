frappe.ui.form.on("Bridrail Settings", {
	refresh(frm) {
		frm.set_df_property("webhook_secret", "description", __("WEBHOOK_FORWARD_SECRET of the gateway. Its WEBHOOK_FORWARD_URL is {0}", [`<code>${window.location.origin}/api/method/bridrail_payments.api.webhook</code>`]));
		if (frm.is_new() || !frm.doc.gateway_url) return;
		frm.add_custom_button(__("Check the gateway"), () => frm.call("test_connection").then(({ message }) => message && frappe.msgprint(__("The gateway answers. Environment: {0}. Ready: {1}", [message.environment, message.ready.join(", ") || "-"]))));
	},
});
