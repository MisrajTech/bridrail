"""Makes one order to try the checkout with, and prints its address."""

from . import checkout, orders

order_id = orders.create(
    __AMOUNT__,
    "__CURRENCY__",
    {
        "items": [{"name": "Test item", "quantity": 1, "unit_amount": __AMOUNT__, "category": "Other"}],
        # Made up. Your shop sends the customer's own.
        "customer": {
            "first_name": "Test",
            "last_name": "Customer",
            "email": "test@example.com",
            "phone": "__PHONE__",
            "registered_at": "2025-01-01",
        },
        "billing": {"line1": "Test Street 1", "city": "Test City", "postal_code": "12211", "country": "__COUNTRY__"},
    },
)
print(f"{checkout.base}/orders/{order_id}")
