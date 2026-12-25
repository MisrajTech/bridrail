<?php

declare(strict_types=1);

use App\Http\Controllers\CheckoutController;
use App\Http\Controllers\StaffController;
use Bridrail\Laravel\VerifyWebhook;
use Illuminate\Support\Facades\Route;

// Without the "web" group, so without its CSRF token: the controllers only take JSON from the shop's own pages instead.
Route::get('/api/checkout/session', [CheckoutController::class, 'session']);
Route::get('/api/checkout/status', [CheckoutController::class, 'status']);
Route::post('/api/checkout/pay', [CheckoutController::class, 'pay']);
// Some providers send the customer back with a POST.
Route::match(['get', 'post'], '/api/checkout/return', [CheckoutController::class, 'comeBack']);
// From the gateway. The middleware checks the signature on the raw body, before anything reads it.
Route::post('/api/checkout/webhook', [CheckoutController::class, 'webhook'])->middleware(VerifyWebhook::class);

// Closed until StaffController::isStaff lets somebody in. Add the middleware that knows who is signed in, such as ['web', 'auth'].
Route::get('/api/staff/orders', [StaffController::class, 'orders']);
Route::post('/api/staff/orders/{id}/refunds', [StaffController::class, 'refund']);
//@if pages

// Every order and every staff page is the same HTML file, whose script reads the address.
Route::get('/orders/{id}', fn () => response()->file(public_path('index.html')));
Route::get('/staff/{page}', fn () => response()->file(public_path('index.html')));
//@end
