# Bridrail for PHP

```php
$payments = new Bridrail\Client(); // BRIDRAIL_URL and BRIDRAIL_KEY
$payment = $payments->createPayment(['amount' => 15000, 'currency' => 'SAR', 'reference' => 'order_123', 'returnUrl' => 'https://shop.example/thanks']); // SAR 150.00
header('Location: ' . $payment['nextAction']['url']);
```

Inputs and results are arrays with PHPStan shapes, so editors and static analysis know every field.

## Laravel

The service provider is found by itself. In `config/services.php`:

```php
'bridrail' => ['url' => env('BRIDRAIL_URL'), 'key' => env('BRIDRAIL_KEY'), 'webhook_secret' => env('WEBHOOK_FORWARD_SECRET')],
```

```php
Route::post('/orders/{order}/pay', function (Order $order, Bridrail\Client $payments) {
    $payment = $payments->createPayment(['amount' => $order->amount, 'currency' => 'SAR', 'reference' => (string) $order->id, 'returnUrl' => route('thanks')]);
    $order->update(['payment_id' => $payment['id']]);
    return redirect()->away($payment['nextAction']['url']);
});

// In routes/api.php, or left out of CSRF protection.
Route::post('/webhooks/payments', function (Request $request, Bridrail\Client $payments) {
    $event = $request->attributes->get('payment_event');
    if ($event['type'] === 'payment.succeeded') {
        $payment = $payments->getPayment(['paymentId' => $event['payment']['id']]); // compare with your order
    }
    return response()->noContent();
})->middleware(Bridrail\Laravel\VerifyWebhook::class);
```

Elsewhere: `Bridrail\Webhook::verify($rawBody, $signatureHeader, $secret)`.

## Errors

`PaymentException` has `errorCode`, `outcome`, `retryable` and `nextStep`. When `outcome` is `unknown`, the money may have
moved: look before you pay again.
