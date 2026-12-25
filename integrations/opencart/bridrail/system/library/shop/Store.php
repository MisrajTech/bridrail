<?php

declare(strict_types=1);

namespace Bridrail\Shop;

/** What a shop has to offer. Everything about money is decided in Till; this only reads and writes. */
interface Store
{
    /**
     * Runs $work while nobody else, on any server, can run it for the same order. Throws Busy when the order stays taken.
     *
     * @template T
     * @param callable(): T $work
     * @return T
     */
    public function locked(string $id, callable $work): mixed;

    /** Read again from the database, not from a cache. */
    public function order(string $id): ?Order;

    /** Finds an order by the reference that was sent, or null. */
    public function idOf(string $reference): ?string;

    /** Finds an order by the id of one of its payments, or null. For refund events, which may not carry the reference. */
    public function idOfPayment(string $paymentId): ?string;

    /** @return array<string, mixed> What save() was last given, or an empty array. */
    public function load(string $id): array;

    /** @param array<string, mixed> $ledger */
    public function save(string $id, array $ledger): void;

    /**
     * Marks the order as paid and ready to ship, and keeps $ledger, all in one step: either everything is written or
     * nothing. Called at most once for an order. Throw if it did not work, and the webhook is delivered again.
     *
     * @param array<string, mixed> $payment
     * @param array<string, mixed> $ledger
     */
    public function paid(string $id, array $payment, array $ledger): void;

    /** The state of the payment has changed, short of being paid: "open" (can be paid), "waiting", "failed" or "unresolved". */
    public function state(string $id, string $state): void;

    /** A sentence for the people who run the shop, on the order. $urgent: somebody has to do something. */
    public function note(string $id, string $text, bool $urgent = false): void;

    /**
     * Something about a refund is known now that was not known when it was asked for.
     *
     * @param array<string, mixed> $refund
     */
    public function refunded(string $id, array $refund): void;
}
