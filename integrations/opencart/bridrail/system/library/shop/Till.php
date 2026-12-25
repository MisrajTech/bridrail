<?php

declare(strict_types=1);

namespace Bridrail\Shop;

use Bridrail\Client;
use Bridrail\PaymentException;
use Bridrail\Webhook;

/**
 * The money rules, once, for every PHP shop:
 *
 * - The amount is the order's, read on the server when the attempt starts.
 * - Every attempt has its own key and is written on the order before anybody is asked.
 * - When nobody knows whether money moved, the order is unresolved and nothing new is started.
 * - Only the gateway's answer counts. A returning customer and a webhook are both just a reason to ask.
 * - Paid and ready to ship is one step, and happens once.
 * - Every refund has a record and a key of its own, written first.
 *
 * An attempt is asking (sent, no answer yet), open, processing, paid, closed, lost (may exist, cannot be found), wrong
 * (paid, but not this order's amount) or again (paid although another one already counts).
 *
 * @phpstan-type Attempt array{n: int, key: string, amount: int, currency: string, status: string, at: int, id?: string, transaction?: string, provider?: string, next?: array<string, mixed>, request?: array<string, mixed>, reason?: string}
 * @phpstan-type Refund array{n: int, key: string, payment: string, amount: int, currency: string, status: string, at: int, id?: string, reason?: string}
 */
final class Till
{
    public const MAX_ATTEMPTS = 20;
    /** How long a payment page is taken to be open. */
    private const REUSE = 600;
    /** The gateway remembers a finished key for 24 hours. An hour less, so that clocks may differ. */
    private const KEY_LIVES = 23 * 3600;

    /** @var callable(): int */
    private $now;

    public function __construct(private readonly Client $client, private readonly Store $store, ?callable $now = null)
    {
        $this->now = $now ?? 'time';
    }

    /**
     * The customer wants to pay.
     *
     * @return array{state: string, next?: array<string, mixed>, reason?: string} state is "open" with where to send the
     *   customer in next, "paid", "checking" (do not pay again), or "failed" (nothing was taken, trying again is safe)
     */
    public function pay(string $id): array
    {
        return $this->store->locked($id, function () use ($id): array {
            [$order, $ledger] = $this->look($id);
            if ($order->paid || $this->has($ledger, 'paid')) {
                return ['state' => 'paid'];
            }
            if ($this->has($ledger, 'lost', 'asking', 'processing', 'wrong')) {
                return ['state' => 'checking'];
            }
            $last = $ledger['attempts'] ? $ledger['attempts'][count($ledger['attempts']) - 1] : null;
            // Their page is still there. A second one could take the money twice.
            if ($last && $last['status'] === 'open' && isset($last['next']) && $last['amount'] === $order->amount && $last['currency'] === $order->currency && ($this->now)() - $last['at'] < self::REUSE) {
                return ['state' => 'open', 'next' => $last['next']];
            }
            $n = count($ledger['attempts']) + 1;
            if ($n > self::MAX_ATTEMPTS) {
                return ['state' => 'failed', 'reason' => 'too_many_attempts'];
            }
            $key = "{$order->reference}-$n";
            $request = ['amount' => $order->amount, 'currency' => $order->currency, 'reference' => $order->reference, 'idempotencyKey' => $key] + $order->details;
            $at = $n - 1;
            $ledger['attempts'][$at] = ['n' => $n, 'key' => $key, 'amount' => $order->amount, 'currency' => $order->currency, 'status' => 'asking', 'at' => ($this->now)(), 'request' => $request];
            // Written before anybody is asked: a server that dies now leaves a trace, not a riddle.
            $this->store->save($id, $ledger);
            $ledger = $this->ask($id, $order, $ledger, $at);
            // A provider that needs no page has answered at once.
            if ($ledger['attempts'][$at]['status'] === 'open' && !isset($ledger['attempts'][$at]['next'])) {
                [$order, $ledger] = $this->look($id);
            }
            $attempt = $ledger['attempts'][$at];
            return match ($attempt['status']) {
                'open' => isset($attempt['next']) ? ['state' => 'open', 'next' => $attempt['next']] : ['state' => 'checking'],
                'paid' => ['state' => 'paid'],
                'closed' => ['state' => 'failed', 'reason' => $attempt['reason'] ?? 'declined'],
                default => ['state' => 'checking'],
            };
        });
    }

    /**
     * Asks about every attempt that is not finished, and brings the order up to date. For the customer who comes back, for
     * a timer, and for the button "check now".
     *
     * @return string paid, checking, open or failed
     */
    public function settle(string $id): string
    {
        return $this->store->locked($id, function () use ($id): string {
            [$order, $ledger] = $this->look($id);
            if (array_intersect(array_column($ledger['refunds'], 'status'), ['lost', 'asking', 'pending'])) {
                [$ledger] = $this->countRefunds($id, $ledger, false);
            }
            return $this->summary($order, $ledger);
        });
    }

    /**
     * A webhook from the gateway. Pass the body exactly as it arrived.
     *
     * @return array{0: int, 1: string} The HTTP status to answer with, and a word for the log. Anything but 2xx makes the
     *   provider deliver again.
     */
    public function webhook(string $body, ?string $signature, #[\SensitiveParameter] string $secret): array
    {
        try {
            $event = Webhook::verify($body, $signature, $secret);
        } catch (\Bridrail\WebhookException | \JsonException) {
            return [401, 'not_genuine'];
        }
        $payment = $event['payment'] ?? null;
        $refund = $event['refund'] ?? null;
        $known = (string) ($payment['id'] ?? $refund['paymentId'] ?? '');
        $id = match (true) {
            isset($payment['reference']) => $this->store->idOf((string) $payment['reference']),
            $known !== '' => $this->store->idOfPayment($known),
            default => null,
        };
        if ($id === null) {
            // Another shop behind the same gateway, or an order that is gone. Asking for it again would not help.
            return [200, 'not_ours'];
        }
        try {
            return $this->store->locked($id, function () use ($id, $event, $payment, $refund): array {
                $ledger = $this->ledger($id);
                if (in_array($event['id'], $ledger['events'], true)) {
                    return [200, 'duplicate'];
                }
                $away = false;
                if ($payment !== null) {
                    [, $ledger, $away] = $this->look($id, (string) $payment['id']);
                }
                if ($refund !== null) {
                    $ledger = $this->refundEvent($id, $ledger, $refund);
                } elseif (in_array($payment['status'] ?? '', ['refunded', 'partially_refunded'], true)) {
                    [$ledger, $more] = $this->countRefunds($id, $ledger, true);
                    $away = $away || $more;
                }
                if ($away) {
                    return [503, 'gateway_away'];
                }
                // Kept only now, so that an event whose work failed is worked on again.
                $ledger['events'] = array_slice([...$ledger['events'], $event['id']], -100);
                $this->store->save($id, $ledger);
                return [200, 'handled'];
            });
        } catch (Busy) {
            return [503, 'busy'];
        }
    }

    /**
     * Returns money.
     *
     * @return array{state: string, refund?: array<string, mixed>, message?: string} state is "succeeded", "pending", "failed"
     *   (no money moved), "already" (an earlier one was confirmed meanwhile, nothing was sent) or "unresolved" (it may have
     *   moved: do not repeat it anywhere else)
     */
    public function refund(string $id, int $amount, string $reason = ''): array
    {
        return $this->store->locked($id, function () use ($id, $amount, $reason): array {
            $ledger = $this->ledger($id);
            $paid = null;
            foreach ($ledger['attempts'] as $attempt) {
                if ($attempt['status'] === 'paid') {
                    $paid = $attempt;
                }
            }
            if ($paid === null) {
                return ['state' => 'failed', 'message' => 'No payment through Bridrail is on this order'];
            }
            $given = 0;
            $at = null;
            foreach ($ledger['refunds'] as $index => $refund) {
                if ($refund['status'] === 'failed') {
                    continue;
                }
                // Whoever asked was told "no answer", and it has been confirmed since. Asking again now would return the money twice.
                if ($refund['amount'] === $amount && in_array($refund['was'] ?? null, ['asking', 'lost'], true) && !isset($refund['told'])) {
                    $ledger['refunds'][$index]['told'] = true;
                    $this->store->save($id, $ledger);
                    return ['state' => 'already', 'refund' => $refund, 'message' => "Refund {$refund['key']} has gone through in the meantime, and nothing new was sent. For another refund of the same amount, ask once more"];
                }
                if ($refund['status'] === 'lost' || ($refund['status'] === 'asking' && ($refund['amount'] !== $amount || ($this->now)() - $refund['at'] > self::KEY_LIVES))) {
                    return ['state' => 'unresolved', 'refund' => $refund, 'message' => "Refund {$refund['key']} has no answer yet. Look it up in the provider's dashboard before you return any more money"];
                }
                if ($refund['status'] === 'asking') {
                    $at = $index;
                    continue;
                }
                $given += $refund['amount'];
            }
            if ($amount < 1 || $given + $amount > $paid['amount']) {
                return ['state' => 'failed', 'message' => 'That is more than what is left of the payment'];
            }
            if ($at === null) {
                $n = count($ledger['refunds']) + 1;
                $at = $n - 1;
                $ledger['refunds'][$at] = ['n' => $n, 'key' => preg_replace('/-\d+$/', '', $paid['key']) . "-refund-$n", 'payment' => $paid['id'], 'amount' => $amount, 'currency' => $paid['currency'], 'status' => 'asking', 'at' => ($this->now)(), 'reason' => mb_substr($reason, 0, 200)];
                $this->store->save($id, $ledger);
            }
            $refund = $ledger['refunds'][$at];
            try {
                // An unanswered refund is sent again with the same key and the same content: the gateway returns the first result.
                $answer = $this->client->refundPayment(array_filter(['paymentId' => $refund['payment'], 'amount' => $refund['amount'], 'currency' => $refund['currency'], 'reason' => $refund['reason'], 'idempotencyKey' => $refund['key']], static fn ($value) => $value !== ''));
                $refund['id'] = $answer['id'];
                $refund['status'] = in_array($answer['status'], ['pending', 'succeeded', 'failed'], true) ? $answer['status'] : 'lost';
            } catch (PaymentException $error) {
                $refund['status'] = $error->outcome !== 'unknown' && $error->errorCode !== 'idempotency_in_progress' ? 'failed'
                    : (in_array($error->errorCode, ['gateway_unreachable', 'invalid_answer', 'idempotency_in_progress'], true) ? 'asking' : 'lost');
                $refund['error'] = $error->errorCode;
                $ledger['refunds'][$at] = $refund;
                $this->store->save($id, $ledger);
                return $refund['status'] === 'failed'
                    ? ['state' => 'failed', 'refund' => $refund, 'message' => $error->getMessage()]
                    : ['state' => 'unresolved', 'refund' => $refund, 'message' => $refund['status'] === 'asking'
                        ? 'The gateway did not answer. Ask for the same refund again: it carries the same key, so the money goes back once'
                        : "The provider did not confirm refund {$refund['key']}. Look it up in the provider's dashboard before you return any more money"];
            }
            $ledger['refunds'][$at] = $refund;
            $this->store->save($id, $ledger);
            return ['state' => $refund['status'] === 'lost' ? 'unresolved' : $refund['status'], 'refund' => $refund];
        });
    }

    /**
     * A person looked in the provider's dashboard and found nothing: lost attempts and refunds are closed, and the customer
     * may pay again. $who goes on the order.
     */
    public function release(string $id, string $who): int
    {
        return $this->store->locked($id, function () use ($id, $who): int {
            $ledger = $this->ledger($id);
            $count = 0;
            foreach (['attempts' => 'closed', 'refunds' => 'failed'] as $list => $end) {
                foreach ($ledger[$list] as &$entry) {
                    if ($entry['status'] === 'lost' || ($list === 'refunds' && $entry['status'] === 'asking')) {
                        $entry['status'] = $end;
                        $entry['reason'] = 'released by a person';
                        $count += 1;
                    }
                }
                unset($entry);
            }
            if ($count > 0) {
                $this->store->save($id, $ledger);
                $this->store->note($id, "$who checked the provider's dashboard and found no money moved. The customer may pay again.");
                if (!$this->has($ledger, 'paid', 'asking', 'processing', 'wrong')) {
                    $this->store->state($id, 'failed');
                }
            }
            return $count;
        });
    }

    /** @return array{attempts: list<array<string, mixed>>, refunds: list<array<string, mixed>>, events: list<string>} */
    public function ledger(string $id): array
    {
        return $this->store->load($id) + ['attempts' => [], 'refunds' => [], 'events' => []];
    }

    /** @param array<string, mixed> $ledger */
    private function has(array $ledger, string ...$states): bool
    {
        return array_intersect(array_column($ledger['attempts'], 'status'), $states) !== [];
    }

    /** @param array<string, mixed> $ledger */
    private function summary(Order $order, array $ledger): string
    {
        $last = $ledger['attempts'] ? $ledger['attempts'][count($ledger['attempts']) - 1]['status'] : 'closed';
        return match (true) {
            $order->paid || $this->has($ledger, 'paid') => 'paid',
            $this->has($ledger, 'lost', 'asking', 'processing', 'wrong') => 'checking',
            $last === 'open' => 'open',
            default => 'failed',
        };
    }

    /**
     * Sends the request of an attempt, the first time or again. The same key with the same content never makes a second
     * payment.
     *
     * @param array<string, mixed> $ledger
     * @return array<string, mixed>
     */
    private function ask(string $id, Order $order, array $ledger, int $at, bool $again = false): array
    {
        $attempt = $ledger['attempts'][$at];
        try {
            $payment = $this->client->createPayment($attempt['request']);
            $attempt = ['status' => 'open', 'id' => $payment['id'], 'provider' => $payment['provider']] + $attempt;
            // The page of an attempt that was only recovered is shown to nobody: the order may have changed since.
            if (isset($payment['nextAction']) && ($this->now)() - $attempt['at'] < self::REUSE) {
                $attempt['next'] = $payment['nextAction'];
            }
        } catch (PaymentException $error) {
            $old = ($this->now)() - $attempt['at'] > self::KEY_LIVES;
            $silent = in_array($error->errorCode, ['gateway_unreachable', 'invalid_answer', 'idempotency_in_progress'], true);
            $attempt['status'] = $silent && !$old ? 'asking' : ($silent || $error->outcome === 'unknown' || $error->errorCode === 'idempotency_conflict' ? 'lost' : 'closed');
            $attempt['reason'] = $error->errorCode;
            if (isset($error->details['provider'])) {
                $attempt['provider'] = $error->details['provider'];
            }
        }
        if ($attempt['status'] !== 'asking') {
            // It holds the customer's details, and is only needed to repeat the question.
            unset($attempt['request']);
        }
        $ledger['attempts'][$at] = $attempt;
        $this->store->save($id, $ledger);
        if ($attempt['status'] === 'closed' && isset($error) && $error->errorCode !== 'declined') {
            $this->store->note($id, "Attempt {$attempt['key']} was not started, and no money moved: {$error->getMessage()} ({$error->errorCode})");
        }
        if ($again && !$order->paid && in_array($attempt['status'], ['open', 'closed'], true) && !$this->has($ledger, 'paid', 'lost', 'asking', 'processing', 'wrong')) {
            // The riddle is solved: the customer can go on.
            $this->store->state($id, $attempt['status'] === 'open' ? 'open' : 'failed');
        }
        if (in_array($attempt['status'], ['asking', 'lost'], true)) {
            $this->store->state($id, 'unresolved');
            if ($attempt['status'] === 'lost') {
                $this->store->note($id, "Nobody knows whether attempt {$attempt['key']} became a payment ({$attempt['reason']}). No other one is started. Look for the reference {$order->reference} in the provider's dashboard.", true);
            }
        }
        return $ledger;
    }

    /**
     * Brings the order up to date with what the gateway says now.
     *
     * @return array{0: Order, 1: array<string, mixed>, 2: bool} The last is true when the gateway could not say everything.
     */
    private function look(string $id, ?string $hint = null): array
    {
        $order = $this->store->order($id) ?? throw new \OutOfBoundsException("There is no order $id");
        $ledger = $this->ledger($id);
        $away = false;
        $answers = [];

        foreach ($ledger['attempts'] as $at => $attempt) {
            if ($attempt['status'] === 'asking' && isset($attempt['request'])) {
                if (($this->now)() - $attempt['at'] > self::KEY_LIVES) {
                    // The gateway has forgotten the key, so the same request could now make a second payment.
                    $ledger['attempts'][$at] = ['status' => 'lost', 'reason' => 'no_answer'] + $attempt;
                    unset($ledger['attempts'][$at]['request']);
                    $this->store->save($id, $ledger);
                } else {
                    $ledger = $this->ask($id, $order, $ledger, $at, true);
                    $away = $away || $ledger['attempts'][$at]['status'] === 'asking';
                }
            }
            if ($ledger['attempts'][$at]['status'] === 'lost' && isset($ledger['attempts'][$at]['provider'])) {
                $found = $this->find($ledger, $ledger['attempts'][$at]['provider'], $order->reference);
                if ($found !== null) {
                    $ledger['attempts'][$at] = ['status' => 'open', 'id' => $found['id']] + $ledger['attempts'][$at];
                    $this->store->save($id, $ledger);
                    if (!$order->paid && !$this->has($ledger, 'paid', 'lost', 'asking', 'processing', 'wrong')) {
                        $this->store->state($id, 'open');
                    }
                }
            }
            // A server may have died between writing the ledger and marking the order: then it is marked now.
            $unmarked = $ledger['attempts'][$at]['status'] === 'paid' && !$order->paid;
            if (isset($ledger['attempts'][$at]['id']) && ($unmarked || in_array($ledger['attempts'][$at]['status'], ['open', 'processing'], true))) {
                try {
                    $answers[$at] = $this->client->getPayment(['paymentId' => $ledger['attempts'][$at]['id']]);
                } catch (PaymentException) {
                    $away = true;
                }
            }
        }

        if ($hint !== null && !in_array($hint, array_column($ledger['attempts'], 'id'), true) && !in_array($hint, array_column($ledger['attempts'], 'transaction'), true)) {
            try {
                $payment = $this->client->getPayment(['paymentId' => $hint]);
                $money = $payment['transactionId'] ?? $payment['id'];
                $known = array_filter($answers, static fn (array $answer): bool => ($answer['transactionId'] ?? $answer['id']) === $money);
                $known = $known || in_array($money, array_column($ledger['attempts'], 'transaction'), true);
                // Only a payment that names this order may count for it.
                if (!$known && ($payment['reference'] ?? null) === $order->reference) {
                    $at = $this->first($ledger, 'lost') ?? count($ledger['attempts']);
                    $before = $ledger['attempts'][$at] ?? ['n' => $at + 1, 'key' => "{$order->reference}-" . ($at + 1), 'amount' => $payment['amount'] ?? $order->amount, 'currency' => $payment['currency'] ?? $order->currency, 'at' => ($this->now)()];
                    $ledger['attempts'][$at] = ['status' => 'open', 'id' => $payment['id'], 'provider' => $payment['provider']] + $before;
                    $this->store->save($id, $ledger);
                    $answers[$at] = $payment;
                }
            } catch (PaymentException) {
                $away = true;
            }
        }

        foreach ($answers as $at => $payment) {
            [$order, $ledger, $more] = $this->apply($id, $order, $ledger, $at, $payment);
            $away = $away || $more;
        }
        return [$order, $ledger, $away];
    }

    /**
     * One answer about one attempt.
     *
     * @param array<string, mixed> $ledger
     * @param array<string, mixed> $payment
     * @return array{0: Order, 1: array<string, mixed>, 2: bool}
     */
    private function apply(string $id, Order $order, array $ledger, int $at, array $payment): array
    {
        $attempt = $ledger['attempts'][$at];
        $before = $attempt['status'];
        $away = false;
        $fits = ($payment['amount'] ?? null) === $order->amount && ($payment['currency'] ?? null) === $order->currency;
        // Or the other way round: the order is marked with this very payment, and the ledger does not know it yet.
        $mine = $order->paid && $order->paidBy !== null && in_array($order->paidBy, [$payment['id'], $payment['transactionId'] ?? null], true);
        $already = !$mine && ($order->paid || $this->has(['attempts' => array_diff_key($ledger['attempts'], [$at => true])], 'paid'));

        // Pay-later providers only reserve. Take the money if this order still needs it, and let go of it otherwise.
        if ($payment['status'] === 'authorized') {
            try {
                $take = $fits && !$already;
                $change = ['paymentId' => $payment['id'], 'idempotencyKey' => $attempt['key'] . ($take ? '-capture' : '-void')];
                $payment = $take ? $this->client->capturePayment($change) : $this->client->voidPayment($change);
            } catch (PaymentException $error) {
                $away = true;
                if ($error->outcome === 'unknown') {
                    $this->store->note($id, "The reserved money of {$payment['id']} was asked for, and the answer was lost. It is checked again.", false);
                }
            }
        }
        if (isset($payment['transactionId'])) {
            $attempt['transaction'] = $payment['transactionId'];
        }
        $taken = in_array($payment['status'], ['succeeded', 'partially_refunded'], true);
        $attempt['status'] = match (true) {
            $taken && $already => 'again',
            ($payment['status'] === 'succeeded' || ($taken && ($mine || $before === 'paid'))) && $fits => 'paid',
            $taken, $payment['status'] === 'refunded' => 'wrong',
            in_array($payment['status'], ['processing', 'authorized', 'unknown'], true) => 'processing',
            in_array($payment['status'], ['failed', 'canceled', 'expired', 'voided'], true) => 'closed',
            default => 'open',
        };
        if ($attempt['status'] === 'closed') {
            $attempt['reason'] = $payment['failure']['reason'] ?? $payment['failure']['code'] ?? $payment['status'];
        }
        if ($attempt['status'] !== 'open') {
            unset($attempt['next']);
        }
        if ($attempt === $ledger['attempts'][$at] && !($attempt['status'] === 'paid' && !$order->paid)) {
            return [$order, $ledger, $away];
        }
        $ledger['attempts'][$at] = $attempt;

        if ($attempt['status'] === 'paid' && !$order->paid) {
            $this->store->paid($id, $payment, $ledger);
            return [new Order($order->id, $order->reference, $order->amount, $order->currency, true, $order->details, $payment['transactionId'] ?? $payment['id']), $ledger, $away];
        }
        $this->store->save($id, $ledger);
        if ($attempt['status'] === $before) {
            return [$order, $ledger, $away];
        }
        $sum = isset($payment['amount'], $payment['currency']) && Money::knows($payment['currency']) ? Money::toDecimal($payment['amount'], $payment['currency']) . ' ' . $payment['currency'] : 'an unknown amount';
        if ($attempt['status'] === 'again') {
            $this->store->note($id, "The customer paid a second time: $sum, payment {$payment['id']}. Refund it at the provider.", true);
        } elseif ($attempt['status'] === 'wrong') {
            $this->store->state($id, 'unresolved');
            $this->store->note($id, "Payment {$payment['id']} is {$payment['status']} with $sum, and the order asks for " . Money::toDecimal($order->amount, $order->currency) . " {$order->currency}. Do not ship before you have looked at it.", true);
        } elseif (!$already) {
            if ($attempt['status'] === 'processing') {
                $this->store->state($id, 'waiting');
            } elseif ($attempt['status'] === 'closed' && !$this->has($ledger, 'lost', 'asking', 'processing', 'wrong', 'open')) {
                $this->store->state($id, 'failed');
            }
        }
        return [$order, $ledger, $away];
    }

    /**
     * Looks for a payment whose id was never learned. Finding nothing proves nothing: the request may still be on its way.
     *
     * @param array<string, mixed> $ledger
     * @return array<string, mixed>|null
     */
    private function find(array $ledger, string $provider, string $reference): ?array
    {
        try {
            $found = $this->client->findPayment(['provider' => $provider, 'reference' => $reference]);
        } catch (PaymentException) {
            return null;
        }
        $payment = $found['payment'] ?? null;
        return $payment && !in_array($payment['id'], array_column($ledger['attempts'], 'id'), true) ? $payment : null;
    }

    /** @param array<string, mixed> $ledger */
    private function first(array $ledger, string $status): ?int
    {
        $at = array_search($status, array_column($ledger['attempts'], 'status'), true);
        return $at === false ? null : (int) $at;
    }

    /**
     * @param array<string, mixed> $ledger
     * @param array<string, mixed> $refund
     * @return array<string, mixed>
     */
    private function refundEvent(string $id, array $ledger, array $refund): array
    {
        $at = null;
        foreach ($ledger['refunds'] as $index => $known) {
            if (($known['id'] ?? null) === $refund['id']) {
                $at = $index;
                break;
            }
            // One that was never confirmed, and this is most likely its answer.
            if ($at === null && !isset($known['id']) && in_array($known['status'], ['lost', 'asking'], true) && $known['amount'] === ($refund['amount'] ?? null)) {
                $at = $index;
            }
        }
        if ($at === null) {
            $this->store->note($id, "The provider reports refund {$refund['id']} ({$refund['status']}), which was not made in this shop.", true);
            return $ledger;
        }
        $was = $ledger['refunds'][$at]['status'];
        $status = in_array($refund['status'], ['pending', 'succeeded', 'failed'], true) ? $refund['status'] : $was;
        // Webhooks arrive out of order: what is final stays.
        if ($status === $was || in_array($was, ['succeeded', 'failed'], true)) {
            return $ledger;
        }
        $ledger['refunds'][$at] = ['status' => $status, 'id' => $refund['id'], 'was' => $was] + $ledger['refunds'][$at];
        $this->store->save($id, $ledger);
        $this->store->refunded($id, $ledger['refunds'][$at]);
        return $ledger;
    }

    /**
     * Compares what the provider says was returned with the shop's own records. It can confirm a refund that was never
     * answered. It cannot refute one: the request may still be on its way.
     *
     * @param array<string, mixed> $ledger
     * @return array{0: array<string, mixed>, 1: bool}
     */
    private function countRefunds(string $id, array $ledger, bool $tell): array
    {
        $at = $this->first($ledger, 'paid');
        if ($at === null) {
            return [$ledger, false];
        }
        try {
            $payment = $this->client->getPayment(['paymentId' => $ledger['attempts'][$at]['id']]);
        } catch (PaymentException) {
            return [$ledger, true];
        }
        $returned = $payment['status'] === 'refunded' ? ($payment['amountRefunded'] ?? $payment['amount'] ?? 0) : ($payment['amountRefunded'] ?? 0);
        $sum = static fn (string ...$states): int => array_sum(array_map(static fn (array $refund): int => in_array($refund['status'], $states, true) ? $refund['amount'] : 0, $ledger['refunds']));
        $sure = $sum('succeeded');
        foreach ($ledger['refunds'] as $index => $refund) {
            if (in_array($refund['status'], ['pending', 'asking', 'lost'], true) && $returned >= $sure + $refund['amount']) {
                $sure += $refund['amount'];
                $ledger['refunds'][$index] = ['status' => 'succeeded', 'was' => $refund['status']] + $refund;
                $this->store->save($id, $ledger);
                $this->store->refunded($id, $ledger['refunds'][$index]);
            }
        }
        if ($tell && $returned > $sure + $sum('pending', 'asking', 'lost')) {
            $currency = $ledger['attempts'][$at]['currency'];
            $this->store->note($id, 'The provider has returned ' . Money::toDecimal($returned, $currency) . " $currency, and this shop only knows of " . Money::toDecimal($sure, $currency) . '. Somebody refunded in the provider\'s dashboard.', true);
        }
        return [$ledger, false];
    }
}
