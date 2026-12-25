<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Checkout\Checkout;
use App\Checkout\Order;
use App\Checkout\Orders;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

final class CheckoutController
{
    private const NO_STORE = ['Cache-Control' => 'no-store'];

    public function __construct(private readonly Checkout $checkout, private readonly Orders $orders) {}

    public function session(Request $request): JsonResponse
    {
        return $this->json($this->checkout->session($this->orderOf($request->query('order'))));
    }

    public function status(Request $request): JsonResponse
    {
        return $this->json($this->checkout->statusOf($this->checkout->look($this->orderOf($request->query('order')))));
    }

    public function pay(Request $request): JsonResponse
    {
        abort_unless(self::fromOwnPage($request), 403);
        $amount = $request->json('amount');
        [$status, $answer] = $this->checkout->pay(
            $this->orderOf($request->json('order')),
            (string) $request->json('method'),
            (string) $request->json('locale'),
            is_int($amount) ? $amount : null,
        );

        return $this->json($answer, $status);
    }

    /** Coming back proves nothing, so the provider is asked. */
    public function comeBack(Request $request): RedirectResponse
    {
        $order = $this->orderOf($request->query('order'));
        $this->orders->markBack($order->id);
        $this->checkout->look($order);

        return redirect()->away($this->checkout->pageOf($order), 303, self::NO_STORE);
    }

    /** Only genuine webhooks get here. An exception answers 500, and then the provider delivers again. */
    public function webhook(Request $request): Response
    {
        $this->checkout->receive($request->attributes->get('payment_event'));

        return response()->noContent();
    }

    /** If your order numbers can be guessed, check here that the order belongs to the customer who asks. */
    private function orderOf(mixed $id): Order
    {
        return $this->orders->find(is_string($id) ? $id : '') ?? abort(404);
    }

    /** A page of someone else's cannot send JSON here, and a browser says where a request comes from. */
    public static function fromOwnPage(Request $request): bool
    {
        $own = parse_url(config('checkout.url'));
        $origin = $request->header('Origin');

        return $request->isJson() && ($origin === null || $origin === "{$own['scheme']}://{$own['host']}".(isset($own['port']) ? ":{$own['port']}" : ''));
    }

    /** @param  array<string, mixed>  $body */
    private function json(array $body, int $status = 200): JsonResponse
    {
        return response()->json($body, $status, self::NO_STORE);
    }
}
