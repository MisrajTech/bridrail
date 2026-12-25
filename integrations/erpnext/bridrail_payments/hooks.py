app_name = "bridrail_payments"
app_title = "Bridrail Payments"
app_publisher = "BrdgPay"
app_description = "Regional ways to pay in ERPNext, through your own Bridrail gateway"
app_email = ""
app_license = "GPL-3.0-or-later"

required_apps = ["frappe/payments", "frappe/erpnext"]

# For the customer who never comes back, when no webhook does either.
scheduler_events = {"cron": {"*/5 * * * *": ["bridrail_payments.till.settle_open"]}}

# What each document costs, asked on the server when the customer pays. Another app can add its own document here:
#   bridrail_amount = {"My Document": "my_app.payments.amount_of"}   # returns (amount, currency, is_paid)
bridrail_amount = {"Payment Request": "bridrail_payments.till.amount_of_payment_request"}
