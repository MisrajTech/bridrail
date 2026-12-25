# The currencies whose minor units the gateway knows.
SUPPORTED_CURRENCIES = [
    "SAR", "AED", "QAR", "EGP", "TRY", "LBP", "SYP", "YER", "ILS", "MAD", "DZD", "IRR",
    "KWD", "BHD", "OMR", "JOD", "IQD", "TND", "LYD",
    "USD", "EUR", "GBP", "CHF", "INR", "PKR", "JPY",
]  # fmt: skip

# Odoo's code of a payment method: the gateway's. "card" leaves the choice to the provider's page.
PAYMENT_METHODS_MAPPING = {
    "mada": "mada", "knet": "knet", "benefit": "benefit", "omannet": "omannet", "naps": "naps",
    "stcpay": "stc_pay", "tabby": "tabby", "tamara": "tamara",
}  # fmt: skip

DEFAULT_PAYMENT_METHOD_CODES = {"card"}

# The gateway remembers a finished key for 24 hours. An hour less, so that clocks may differ.
KEY_LIVES_HOURS = 23

SILENT = {"gateway_unreachable", "invalid_answer", "idempotency_in_progress"}
