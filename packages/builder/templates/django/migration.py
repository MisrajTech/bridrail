import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True
    dependencies = []
    operations = [
        migrations.CreateModel(
            name="Order",
            fields=[
                ("id", models.CharField(max_length=64, primary_key=True, serialize=False)),
                ("amount", models.PositiveBigIntegerField()),
                ("currency", models.CharField(max_length=3)),
                ("details", models.JSONField(default=dict)),
                ("status", models.CharField(db_index=True, default="open", max_length=12)),
                ("attempt", models.PositiveSmallIntegerField(default=1)),
                ("method", models.CharField(max_length=20, null=True)),
                ("locale", models.CharField(max_length=2, null=True)),
                ("started_at", models.DateTimeField(null=True)),
                ("payment_id", models.CharField(max_length=255, null=True)),
                ("last_payment_id", models.CharField(max_length=255, null=True)),
                ("provider", models.CharField(max_length=40, null=True)),
                ("next_action", models.JSONField(null=True)),
                ("came_back", models.BooleanField(default=False)),
                ("declined", models.CharField(max_length=40, null=True)),
                ("paid_with", models.CharField(max_length=255, null=True)),
                ("captured", models.PositiveBigIntegerField(default=0)),
                ("refunded", models.PositiveBigIntegerField(default=0)),
                ("to_ship", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("paid_at", models.DateTimeField(null=True)),
            ],
        ),
        migrations.CreateModel(
            name="Refund",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("number", models.PositiveSmallIntegerField()),
                ("amount", models.PositiveBigIntegerField()),
                ("status", models.CharField(max_length=12)),
                (
                    "order",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT, related_name="refunds", to="shop.order"
                    ),
                ),
            ],
            options={
                "constraints": [models.UniqueConstraint(fields=("order", "number"), name="one_refund_per_number")]
            },
        ),
        migrations.CreateModel(
            name="Review",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("order_id", models.CharField(max_length=64)),
                ("payment_id", models.CharField(max_length=255)),
                ("reason", models.CharField(max_length=200)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(fields=("order_id", "payment_id", "reason"), name="one_review_each")
                ]
            },
        ),
    ]
