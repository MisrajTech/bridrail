-- A copy of this database must never move money.
UPDATE payment_provider SET bridrail_url = NULL, bridrail_key = NULL, bridrail_webhook_secret = NULL;
