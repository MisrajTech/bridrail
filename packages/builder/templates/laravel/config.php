<?php

declare(strict_types=1);

return [
    // How the checkout looks and which ways to pay it offers. Nothing in that file is secret.
    'settings' => json_decode((string) file_get_contents(__DIR__.'/checkout.json'), true, flags: JSON_THROW_ON_ERROR),
    // The shop as customers see it, without a slash at the end.
    'url' => env('PUBLIC_URL', '__PUBLIC_URL__'),
    'test_mode' => env('PAYMENT_ENVIRONMENT', 'sandbox') !== 'production',
    'gateway' => [
        'url' => env('BRIDRAIL_URL', 'http://127.0.0.1:8080'),
        'key' => env('BRIDRAIL_KEY'),
        'webhook_secret' => env('WEBHOOK_FORWARD_SECRET'),
    ],
];
