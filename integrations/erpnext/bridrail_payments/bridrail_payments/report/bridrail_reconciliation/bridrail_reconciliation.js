frappe.query_reports["Bridrail Reconciliation"] = {
	filters: [
		{ fieldname: "from_date", label: __("From"), fieldtype: "Date", default: frappe.datetime.add_days(frappe.datetime.get_today(), -7), reqd: 1 },
		{ fieldname: "to_date", label: __("To"), fieldtype: "Date", default: frappe.datetime.get_today(), reqd: 1 },
		{ fieldname: "only_problems", label: __("Only what needs a look"), fieldtype: "Check", default: 1 },
	],
	formatter(value, row, column, data, original) {
		const shown = original(value, row, column, data);
		return column.fieldname === "result" && data?.result !== "matched" ? `<b>${shown}</b>` : shown;
	},
};
