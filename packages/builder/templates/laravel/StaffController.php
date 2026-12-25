<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Checkout\Checkout;
use App\Checkout\Order;
use App\Checkout\Orders;
use Bridrail\PaymentException;
use DateTimeImmutable;
use DateTimeZone;
use DomainException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** What the people who run the shop may see and do. */
final class StaffController
{
    private const FILTERS = ['all', 'open', 'processing', 'paid', 'failed', 'unresolved', 'refunded'];

    private const DAYS = ['today' => 0, 'week' => 6, 'month' => 29];

    public function __construct(private readonly Checkout $checkout, private readonly Orders $orders) {}

    /**
     * Who may see every order and send money back. Nobody, until you write it, for example
     * `return (bool) $request->user()?->is_admin;`. Return true only for your own staff.
     */
    private function isStaff(Request $request): bool
    {
        return false;
    }

    public function orders(Request $request): JsonResponse
    {
        abort_unless($this->isStaff($request), 403);
        $filter = $request->query('filter', 'all');
        abort_unless(in_array($filter, self::FILTERS, true), 400);

        return response()->json(['orders' => self::rows($this->orders->latest($filter, self::since($request->query('period'))))], 200, ['Cache-Control' => 'no-store']);
    }

    public function refund(Request $request, string $id): JsonResponse
    {
        abort_unless($this->isStaff($request) && CheckoutController::fromOwnPage($request), 403);
        [$number, $amount] = [$request->json('number'), $request->json('amount')];
        abort_unless(is_int($number) && $number > 0 && ($amount === null || is_int($amount)), 400);
        try {
            return response()->json(['refund' => $this->checkout->refund($id, $number, $amount)]);
        } catch (DomainException $error) {
            return response()->json(['error' => $error->getMessage()], 409);
        } catch (PaymentException $error) {
            return response()->json(['error' => $error->errorCode], 502);
        }
    }

    /**
     * Only what the pages show. Names, addresses and phone numbers stay here.
     *
     * @param  list<Order>  $orders
     * @return list<array<string, mixed>>
     */
    public static function rows(array $orders): array
    {
        $date = fn (?int $at): ?string => $at === null ? null : gmdate(DATE_ATOM, $at);

        return array_map(fn (Order $order): array => [
            'reference' => $order->id,
            'status' => $order->status,
            'amount' => $order->amount,
            'currency' => $order->currency,
            'method' => $order->method,
            'provider' => $order->provider,
            'createdAt' => $date($order->createdAt),
            'paidAt' => $date($order->paidAt),
            'refunded' => $order->refunded,
            'attempts' => $order->paymentId !== null || $order->paidWith !== null ? $order->attempt : $order->attempt - 1,
        ], $orders);
    }

    /** Midnight, as many days ago, where the shop is. */
    public static function since(?string $period): int
    {
        $days = self::DAYS[$period ?? ''] ?? null;

        return $days === null ? 0 : (new DateTimeImmutable("today -$days days", new DateTimeZone('__TIME_ZONE__')))->getTimestamp();
    }
}
