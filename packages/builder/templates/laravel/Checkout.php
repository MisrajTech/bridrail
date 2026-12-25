<?php

declare(strict_types=1);

namespace App\Checkout;

use Bridrail\Client;
use Bridrail\PaymentException;
use Closure;
use Illuminate\Support\Facades\Log;
//@if later
use RuntimeException;
//@end
use Throwable;

/**
 * Which ways to pay there are, starting a payment, and what a payment means for its order.
 *
 * The page talks to this, this talks to the gateway, and the gateway to the payment provider. No card number and no
 * provider key ever comes here.
 */
final class Checkout
{
    /** After these it is not certain that nothing happened, whatever else the error says. */
    private const UNSURE = ['provider_error', 'idempotency_in_progress', 'idempotency_conflict'];

    /** Every try makes a payment at a provider. */
    private const MOST_ATTEMPTS = 20;

    /** @param  array{country: string, methods: list<array<string, mixed>>, session: array<string, mixed>}  $settings */
    public function __construct(
        private readonly Orders $orders,
        private readonly Client $gateway,
        private readonly array $settings,
        private readonly string $base,
        private readonly bool $testMode,
    ) {}

    /**
     * What the page needs to know. Nothing about the customer, and no name of a provider.
     *
     * @return array<string, mixed>
     */
    public function session(Order $order): array
    {
        $order = $this->look($order);
        $line = fn (array $item): array => ['name' => $item['name'], 'quantity' => $item['quantity'], 'unitAmount' => $item['unitAmount']];

        return [
            'order' => ['id' => $order->id, 'amount' => $order->amount, 'currency' => $order->currency, 'items' => array_map($line, $order->details['items'] ?? [])],
            ...$this->statusOf($order),
            'methods' => array_map(fn (array $method): array => array_diff_key($method, ['paymentMethod' => true]), $this->settings['methods']),
            'testMode' => $this->testMode,
            ...$this->settings['session'],
        ];
    }

    /** @return array{status: string, declined?: string} */
    public function statusOf(Order $order): array
    {
        return ['status' => $order->status, ...($order->status === 'failed' && $order->declined !== null ? ['declined' => $order->declined] : [])];
    }

    /**
     * Starts a payment, or leads back to the page that is still open. The amount is the order's. `$seen` is only what the
     * customer was shown.
     *
     * @return array{int, array<string, mixed>} the HTTP status and the answer
     */
    public function pay(Order $order, string $methodId, string $locale, ?int $seen): array
    {
        // Look before a second attempt: the customer may have paid on the page they left. If nobody can say, nobody pays.
        try {
            $order = $this->look($order, strict: true);
        } catch (PaymentException) {
            return [200, ['status' => 'processing']];
        }
        if (! in_array($order->status, ['open', 'failed'], true)) {
            return [200, ['status' => $order->status]];
        }
        if ($seen !== null && $seen !== $order->amount) {
            return [409, ['error' => 'changed']];
        }
        if ($this->method($methodId) === null) {
            return [409, ['error' => 'method_unavailable']];
        }
        if ($order->paymentId !== null) {
            if ($order->method === $methodId && $order->pageIsOpen()) {
                return [200, $this->started($order)];
            }
            $this->orders->endAttempt($order->id, $order->paymentId, 'open');
        }
        if ($order->attempt > self::MOST_ATTEMPTS) {
            return [409, ['error' => 'none']];
        }

        // The order is the lock: of all who press at this moment, on whatever server, one goes on.
        $order = $this->orders->claimAttempt($order, $methodId, $locale === 'ar' ? 'ar' : 'en');
        if ($order === null) {
            return [409, ['error' => 'busy']];
        }
        try {
            $payment = $this->gateway->createPayment($this->requestFor($order));
        } catch (PaymentException $error) {
            return $this->notStarted($order, $error);
        }
        $this->orders->saveStarted($order, $payment);
        if (! isset($payment['nextAction'])) {
            $this->settle($order->id, $payment);
        }
        $order = $this->orders->find($order->id) ?? $order;

        return [200, $order->nextAction === null ? ['status' => $order->status] : $this->started($order)];
    }

    /** @return ?array<string, mixed> */
    private function method(?string $id): ?array
    {
        foreach ($this->settings['methods'] as $method) {
            if ($method['id'] === $id) {
                return $method;
            }
        }

        return null;
    }

    /** @return array<string, mixed> */
    private function requestFor(Order $order): array
    {
        $direct = $this->method($order->method)['paymentMethod'] ?? null;

        return [
            ...$order->details,
            'amount' => $order->amount,
            'currency' => $order->currency,
            'reference' => $order->id,
            'returnUrl' => "{$this->base}/api/checkout/return?order=".rawurlencode($order->id),
            'locale' => $order->locale,
            'country' => $this->settings['country'],
            // Names this try. Sent again, it is the same payment, even if this server died in between.
            'idempotencyKey' => "{$order->id}/payment-{$order->attempt}",
            ...($direct === null ? [] : ['paymentMethod' => $direct]),
        ];
    }

    /** @return array<string, mixed> */
    private function started(Order $order): array
    {
        return ['status' => 'open', 'next' => $order->nextAction, 'resultUrl' => $this->pageOf($order)];
    }

    public function pageOf(Order $order): string
    {
        return "{$this->base}/orders/".rawurlencode($order->id);
    }

    /** @return array{int, array<string, mixed>} */
    private function notStarted(Order $order, PaymentException $error): array
    {
        Log::error("The payment for order {$order->id} was not started: {$error->errorCode}: {$error->getMessage()}");
        if ($error->errorCode === 'gateway_unreachable') {
            // Our own gateway. It remembers this try by its key, so the next press sends the same one again.
            $this->orders->repeatAttempt($order);

            return [502, ['error' => 'provider_unavailable']];
        }
        if (! $this->certain($error)) {
            // The provider may have made a payment. Nobody may pay again, and no other provider is asked.
            $this->orders->markUnresolved($order->id, "attempt {$order->attempt}", 'Nobody knows whether a payment was made');

            return [200, ['status' => 'unresolved']];
        }
        $this->orders->releaseAttempt($order);

        return $error->errorCode === 'declined' ? [402, ['error' => 'declined']] : [502, ['error' => 'provider_unavailable']];
    }

    private function certain(PaymentException $error): bool
    {
        return $error->outcome === 'not_processed' && ! in_array($error->errorCode, self::UNSURE, true);
    }

    /** Asks the provider how the last payment stands, and writes down what that means. `strict` throws when it does not say. */
    public function look(Order $order, bool $strict = false): Order
    {
        $paymentId = $order->paymentId ?? ($order->status === 'failed' ? $order->lastPaymentId : null);
        if ($paymentId === null || in_array($order->status, ['paid', 'refunded'], true)) {
            return $order;
        }
        try {
            $this->settle($order->id, $this->gateway->getPayment(['paymentId' => $paymentId]));
        } catch (PaymentException $error) {
            // A provider that is away must not look like one that says no. The order stays what it is.
            Log::error("Order {$order->id} could not be checked: {$error->errorCode}");
            if ($strict) {
                throw $error;
            }
        }

        return $this->orders->find($order->id) ?? $order;
    }

    /**
     * What a payment means for its order. The return, the webhook and the jobs all end here.
     *
     * @param  array<string, mixed>  $payment
     */
    public function settle(string $id, array $payment): void
    {
        $order = $this->orders->find($id);
        if ($order === null) {
            Log::error("{$payment['provider']} reports a payment for an order this shop does not know: $id");

            return;
        }
        $fits = ($payment['amount'] ?? null) === $order->amount && ($payment['currency'] ?? null) === $order->currency;
        //@if !later
        if ($payment['status'] === 'authorized' && $fits && ! in_array($order->status, ['paid', 'refunded'], true)) {
            // Pay-later companies only reserve the money. This takes it, once, whoever comes first. Until the answer is
            // here the order is being checked, so that nobody can pay again.
            $this->orders->markProcessing($id);
            $payment = $this->gateway->capturePayment(['paymentId' => $payment['id'], 'idempotencyKey' => substr("$id/capture-{$payment['id']}", 0, 200)]);
        }
        $taken = in_array($payment['status'], ['succeeded', 'partially_refunded'], true);
        //@else
        // Reserved money counts as paid here: it is taken when the parcel leaves. See shipPaidOrders.
        $taken = in_array($payment['status'], ['succeeded', 'partially_refunded', 'authorized'], true);
        //@end
        if ($taken && $fits && $this->orders->markPaid($id, $payment['transactionId'] ?? $payment['id'], $order->amount)) {
            return;
        }
        if ($taken || $payment['status'] === 'authorized') {
            $paidWith = $this->orders->find($id)?->paidWith;
            if ($paidWith !== null && in_array($paidWith, [$payment['id'], $payment['transactionId'] ?? null], true)) {
                return; // The same payment again.
            }
            $this->orders->markUnresolved($id, $payment['id'], $paidWith === null ? "Another amount was paid than the order's" : 'Paid twice. Return this payment');

            return;
        }
        match ($payment['status']) {
            'refunded' => $this->orders->markRefunded($id),
            'processing', 'unknown' => $this->orders->markProcessing($id),
            'failed', 'canceled', 'expired', 'voided' => $this->orders->endAttempt($id, $payment['id'], 'failed', $payment['failure']['reason'] ?? $payment['failure']['code'] ?? null),
            default => null,
        };
    }

    /**
     * A genuine webhook. It is only a hint: they come late and out of order, so the provider is asked again.
     *
     * @param  array<string, mixed>  $event
     */
    public function receive(array $event): void
    {
        if (! isset($event['payment'])) {
            return;
        }
        $payment = $this->gateway->getPayment(['paymentId' => $event['payment']['id']]);
        $reference = $payment['reference'] ?? $event['payment']['reference'] ?? null;
        if ($reference !== null) {
            $this->settle($reference, $payment);
        }
    }

    /**
     * Returns money. `$number` counts the refunds you decided on for this order, and each one is sent once. `$amount` is in
     * whole minor units; without it, everything that is left goes back.
     *
     * @return array{number: int, amount: int, status: string}
     */
    public function refund(string $id, int $number, ?int $amount = null): array
    {
        ['known' => $known] = $refund = $this->orders->startRefund($id, $number, $amount);
        unset($refund['known']);
        if ($known) {
            // "started" without an end: somebody is sending it now, or was cut off. The money may be on its way.
            return $refund['status'] === 'started' ? [...$refund, 'status' => 'unknown'] : $refund;
        }
        try {
            $status = $this->gateway->refundPayment([
                'paymentId' => (string) $this->orders->find($id)?->paidWith,
                'amount' => $refund['amount'],
                'idempotencyKey' => "$id/refund-$number",
            ])['status'];
        } catch (PaymentException $error) {
            $certain = $this->certain($error);
            $this->orders->finishRefund($id, $number, $certain ? 'failed' : 'unknown');
            if ($certain) {
                throw $error;
            }

            // The money may be on its way back. Look in the provider's dashboard before anybody refunds again.
            return [...$refund, 'status' => 'unknown'];
        }
        $this->orders->finishRefund($id, $number, $status);

        return [...$refund, 'status' => $status];
    }

    /**
     * Ships paid orders. If the warehouse is down, the order stays on the list, and the next run tries again. `$ship` has to
     * be safe to repeat: give the order number to the warehouse and to the e-mail service as their key.
     *
     * @param  Closure(string): void  $ship
     */
    public function shipPaidOrders(Closure $ship): void
    {
        foreach ($this->orders->toShip() as $id) {
            try {
                //@if later
                $this->takeReserved($id);
                //@end
                $ship($id);
                $this->orders->markShipped($id);
            } catch (Throwable $error) {
                Log::error("Not shipped yet: $id: {$error->getMessage()}");
            }
        }
    }
    //@if later

    /** Takes the reserved money when the parcel leaves. It looks first, so a repeat takes nothing twice. */
    private function takeReserved(string $id): void
    {
        $paymentId = $this->orders->find($id)?->paidWith ?? throw new RuntimeException('This order has no payment');
        $payment = $this->gateway->getPayment(['paymentId' => $paymentId]);
        if ($payment['status'] === 'authorized') {
            $payment = $this->gateway->capturePayment(['paymentId' => $paymentId, 'idempotencyKey' => "$id/capture"]);
        }
        if ($payment['status'] !== 'succeeded') {
            throw new RuntimeException("The money was not taken: the payment is {$payment['status']}");
        }
    }
    //@end

    /** For the customer who never came back while no webhook arrived: asks the provider how the payment ended. */
    public function settleOpenOrders(): void
    {
        foreach ($this->orders->toSettle() as $order) {
            $this->look($order);
        }
    }
}
