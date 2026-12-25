from django.db import models


class Order(models.Model):
    """One order, and what is known about its payment. Change it only through orders.py."""

    id = models.CharField(primary_key=True, max_length=64)
    # Whole minor units: 15000 is SAR 150.00 and KWD 15.000.
    amount = models.PositiveBigIntegerField()
    currency = models.CharField(max_length=3)
    # The customer, the addresses and the lines, in the words of the gateway's client.
    details = models.JSONField(default=dict)
    status = models.CharField(max_length=12, default="open", db_index=True)
    # Which try this is. It goes up when one has ended, and names the payment at the gateway.
    attempt = models.PositiveSmallIntegerField(default=1)
    method = models.CharField(max_length=20, null=True)
    locale = models.CharField(max_length=2, null=True)
    started_at = models.DateTimeField(null=True)
    payment_id = models.CharField(max_length=255, null=True)
    last_payment_id = models.CharField(max_length=255, null=True)
    provider = models.CharField(max_length=40, null=True)
    next_action = models.JSONField(null=True)
    came_back = models.BooleanField(default=False)
    declined = models.CharField(max_length=40, null=True)
    # The payment that paid for this order. Refunds go back through it.
    paid_with = models.CharField(max_length=255, null=True)
    captured = models.PositiveBigIntegerField(default=0)
    refunded = models.PositiveBigIntegerField(default=0)
    to_ship = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    paid_at = models.DateTimeField(null=True)

    def page_is_open(self) -> bool:
        """The customer can still be led back to the payment page, instead of to a second one."""
        from .orders import PAGE_OPEN, now

        return bool(self.next_action and not self.came_back and self.started_at and now() - self.started_at < PAGE_OPEN)


class Refund(models.Model):
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="refunds")
    number = models.PositiveSmallIntegerField()
    amount = models.PositiveBigIntegerField()
    status = models.CharField(max_length=12)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["order", "number"], name="one_refund_per_number")]


class Review(models.Model):
    """What a person has to look at."""

    order_id = models.CharField(max_length=64)
    payment_id = models.CharField(max_length=255)
    reason = models.CharField(max_length=200)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["order_id", "payment_id", "reason"], name="one_review_each")]
