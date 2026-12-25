# bridrail for Ruby

Standard library only.

```ruby
payments = Bridrail::Client.new # BRIDRAIL_URL and BRIDRAIL_KEY
payment = payments.create_payment(amount: 15_000, currency: "SAR", reference: "order_123", return_url: "https://shop.example/thanks") # SAR 150.00
payment[:next_action][:url]
```

## Rails

```ruby
class WebhooksController < ActionController::API
  def payments
    event = Bridrail.verify_webhook(request.raw_post, request.headers["X-Bridrail-Signature"], ENV.fetch("WEBHOOK_FORWARD_SECRET"))
    if event[:type] == "payment.succeeded"
      payment = Bridrail::Client.new.get_payment(payment_id: event[:payment][:id]) # compare with your order
    end
    head :no_content
  rescue Bridrail::WebhookError
    head :unauthorized
  end
end
```

`PaymentError` has `code`, `outcome`, `retryable` and `next_step`. When `outcome` is `"unknown"`, the money may have moved: look
before you pay again.
