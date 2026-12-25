frappe.ui.form.on("Bridrail Payment", {
	refresh(frm) {
		const call = (method, args = {}) => frappe.call({ method: `bridrail_payments.api.${method}`, args: { payment: frm.doc.name, ...args }, freeze: true }).then(({ message }) => { frm.reload_doc(); return message; });
		if (!["Closed", "Failed", "Succeeded"].includes(frm.doc.status)) frm.add_custom_button(__("Ask the provider now"), () => call("check"));
		if (frm.doc.status === "Lost") frm.add_custom_button(__("I looked: no money moved"), () => frappe.confirm(__("Only say so if you have looked in the provider's dashboard. The customer can pay again afterwards."), () => call("release")));
		if (frm.doc.kind === "Payment" && ["Paid", "Again"].includes(frm.doc.status)) {
			frm.add_custom_button(__("Refund"), () => frappe.prompt([{ fieldname: "amount", fieldtype: "Data", label: __("Amount in {0}", [frm.doc.currency]), reqd: 1 }, { fieldname: "reason", fieldtype: "Data", label: __("Reason") }], (values) => call("refund", values).then((made) => made && frappe.show_alert(`${made.name}: ${made.status}`)), __("Refund"), __("Return the money")));
		}
	},
});
