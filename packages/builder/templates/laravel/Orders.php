<?php

declare(strict_types=1);

namespace App\Checkout;

use DomainException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Every change of an order. Keep the conditions in front of each update: they are what keeps two servers, or a slow answer,
 * from paying or shipping twice.
 */
final class Orders
{
    /** Nobody has paid yet, as far as we know. */
    private const UNPAID = ['open', 'processing', 'failed', 'unresolved'];

    /** No call of the gateway takes this long, in seconds. Whoever began and was silent for longer has died. */
    private const ABANDONED = 120;

    /**
     * Called by your cart, with prices from your own catalogue. The number cannot be guessed, because whoever has it can
     * open the order.
     *
     * @param  array<string, mixed>  $details
     */
    public function create(int $amount, string $currency, array $details): string
    {
        if ($amount <= 0) {
            throw new DomainException('An order costs at least one minor unit');
        }
        $id = 'o_'.bin2hex(random_bytes(12));
        DB::table('checkout_orders')->insert([
            'id' => $id,
            'amount' => $amount,
            'currency' => $currency,
            'details' => json_encode($details, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'created_at' => time(),
        ]);

        return $id;
    }

    public function find(string $id): ?Order
    {
        $row = DB::table('checkout_orders')->where('id', $id)->first();

        return $row === null ? null : Order::fromRow($row);
    }

    /**
     * The order, for the one caller that may ask for a payment, and null for the others. A try that was begun and abandoned
     * is taken up as it was.
     */
    public function claimAttempt(Order $order, string $method, string $locale): ?Order
    {
        $claim = ['started_at' => time(), 'status' => 'open', 'declined' => null];
        $open = fn () => DB::table('checkout_orders')->where('id', $order->id)->whereIn('status', ['open', 'failed'])->whereNull('payment_id');
        $claimed = $open()->whereNull('started_at')->update([...$claim, 'method' => $method, 'locale' => $locale])
            ?: $open()->where('started_at', '<', time() - self::ABANDONED)->update($claim);

        return $claimed === 1 ? $this->find($order->id) : null;
    }

    /**
     * Before the customer leaves to pay.
     *
     * @param  array<string, mixed>  $payment
     */
    public function saveStarted(Order $order, array $payment): void
    {
        DB::table('checkout_orders')->where('id', $order->id)->where('attempt', $order->attempt)->update([
            'payment_id' => $payment['id'],
            'provider' => $payment['provider'],
            'next_action' => isset($payment['nextAction']) ? json_encode($payment['nextAction'], JSON_THROW_ON_ERROR) : null,
            'came_back' => false,
        ]);
    }

    /** The provider certainly made no payment. The next try gets a name of its own. */
    public function releaseAttempt(Order $order): void
    {
        DB::table('checkout_orders')->where('id', $order->id)->where('attempt', $order->attempt)->whereNull('payment_id')
            ->update(['started_at' => null, 'attempt' => $order->attempt + 1]);
    }

    /** The gateway was not reached. The next press sends the very same try again. */
    public function repeatAttempt(Order $order): void
    {
        DB::table('checkout_orders')->where('id', $order->id)->where('attempt', $order->attempt)->whereNull('payment_id')
            ->update(['started_at' => 0]);
    }

    /** This payment is over. A slow look at an old payment must not erase a newer one, so it names the payment it means. */
    public function endAttempt(string $id, string $paymentId, string $status, ?string $declined = null): void
    {
        DB::table('checkout_orders')->where('id', $id)->where('payment_id', $paymentId)->whereIn('status', ['open', 'processing', 'failed'])->update([
            'status' => $status,
            'declined' => $declined,
            'attempt' => DB::raw('attempt + 1'),
            'last_payment_id' => $paymentId,
            'payment_id' => null,
            'next_action' => null,
            'started_at' => null,
        ]);
    }

    /** The customer has been back from the payment page, which most providers do not open twice. */
    public function markBack(string $id): void
    {
        DB::table('checkout_orders')->where('id', $id)->update(['came_back' => true]);
    }

    /**
     * True for the one call that turns the order to paid. "Paid" and "to ship" are one write, so that a paid order cannot
     * be forgotten.
     */
    public function markPaid(string $id, string $paymentId, int $captured): bool
    {
        return DB::table('checkout_orders')->where('id', $id)->whereIn('status', self::UNPAID)->whereNull('paid_with')->update([
            'status' => 'paid',
            'paid_with' => $paymentId,
            'captured' => $captured,
            'to_ship' => true,
            'paid_at' => time(),
        ]) === 1;
    }

    public function markProcessing(string $id): void
    {
        DB::table('checkout_orders')->where('id', $id)->whereIn('status', ['open', 'failed'])->update(['status' => 'processing']);
    }

    public function markRefunded(string $id): void
    {
        DB::table('checkout_orders')->where('id', $id)->whereIn('status', [...self::UNPAID, 'paid'])->update(['status' => 'refunded']);
    }

    /**
     * Nobody may pay again until a person has looked. A paid order stays paid. Send this to whoever looks after payments.
     */
    public function markUnresolved(string $id, string $paymentId, string $reason): void
    {
        DB::table('checkout_orders')->where('id', $id)->whereIn('status', self::UNPAID)->update(['status' => 'unresolved']);
        $review = ['order_id' => $id, 'payment_id' => $paymentId, 'reason' => $reason, 'created_at' => time()];
        if (DB::table('checkout_reviews')->insertOrIgnore($review) === 1) {
            Log::error('For a person', $review);
        }
    }

    /** @return list<object{order_id: string, payment_id: string, reason: string}> */
    public function reviews(): array
    {
        return DB::table('checkout_reviews')->orderBy('created_at')->get()->all();
    }

    /** @return list<string> */
    public function toShip(): array
    {
        return DB::table('checkout_orders')->where('to_ship', true)->where('status', 'paid')->orderBy('paid_at')->pluck('id')->all();
    }

    public function markShipped(string $id): void
    {
        DB::table('checkout_orders')->where('id', $id)->update(['to_ship' => false]);
    }

    /**
     * A payment was started, and its end is not known.
     *
     * @return list<Order>
     */
    public function toSettle(): array
    {
        return DB::table('checkout_orders')->whereIn('status', ['open', 'processing', 'unresolved'])->whereNotNull('payment_id')
            ->orderBy('created_at')->limit(200)->get()->map(Order::fromRow(...))->all();
    }

    /**
     * Writes a refund down before it is sent. The same number is the same refund, and then `known` is true. Without an
     * amount, everything that is left goes back. The order is locked meanwhile, so two refunds at once cannot return more
     * than was taken.
     *
     * @return array{number: int, amount: int, status: string, known: bool}
     */
    public function startRefund(string $id, int $number, ?int $amount): array
    {
        return DB::transaction(function () use ($id, $number, $amount): array {
            $order = DB::table('checkout_orders')->where('id', $id)->lockForUpdate()->first();
            $known = DB::table('checkout_refunds')->where('order_id', $id)->where('number', $number)->first();
            if ($known !== null) {
                return ['number' => $number, 'amount' => (int) $known->amount, 'status' => $known->status, 'known' => true];
            }
            if ($order === null || $order->paid_with === null) {
                throw new DomainException('Only a paid order can be refunded');
            }
            $left = (int) $order->captured - (int) $order->refunded;
            $amount ??= $left;
            if ($amount <= 0 || $amount > $left) {
                throw new DomainException("Cannot return $amount: $left is left");
            }
            $refund = ['number' => $number, 'amount' => $amount, 'status' => 'started'];
            DB::table('checkout_refunds')->insert(['order_id' => $id, ...$refund]);
            $this->countRefunds($id);

            return [...$refund, 'known' => false];
        });
    }

    public function finishRefund(string $id, int $number, string $status): void
    {
        DB::transaction(function () use ($id, $number, $status): void {
            DB::table('checkout_orders')->where('id', $id)->lockForUpdate()->first();
            DB::table('checkout_refunds')->where('order_id', $id)->where('number', $number)->update(['status' => $status]);
            $this->countRefunds($id);
        });
    }

    /** Everything but a refused refund counts as money that went back. An order that got all of it back is not shipped. */
    private function countRefunds(string $id): void
    {
        $total = (int) DB::table('checkout_refunds')->where('order_id', $id)->where('status', '<>', 'failed')->sum('amount');
        DB::table('checkout_orders')->where('id', $id)->update(['refunded' => $total]);
        DB::table('checkout_orders')->where('id', $id)->whereIn('status', ['paid', 'refunded'])
            ->update(['status' => DB::raw("CASE WHEN refunded >= captured THEN 'refunded' ELSE 'paid' END")]);
    }

    /**
     * For the pages of the staff: newest first.
     *
     * @return list<Order>
     */
    public function latest(string $status = 'all', int $since = 0): array
    {
        $orders = DB::table('checkout_orders')->where('created_at', '>=', $since)->orderByDesc('created_at')->limit(200);

        return ($status === 'all' ? $orders : $orders->where('status', $status))->get()->map(Order::fromRow(...))->all();
    }
}
