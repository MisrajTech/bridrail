<?php

declare(strict_types=1);

namespace App\Checkout;

/** One order, and what is known about its payment. Change it only through Orders. */
final readonly class Order
{
    /** How long a payment page is taken to be open, in seconds. Providers keep theirs for longer. */
    private const PAGE_OPEN = 600;

    /**
     * @param  int  $amount  whole minor units: 15000 is SAR 150.00 and KWD 15.000
     * @param  array<string, mixed>  $details  the customer, the addresses and the lines, in the words of the gateway
     * @param  string  $status  open, processing, paid, failed, unresolved or refunded
     * @param  int  $attempt  goes up when a try has ended, and names the payment at the gateway
     * @param  ?string  $paidWith  the payment that paid for this order: refunds go back through it
     * @param  ?array<string, mixed>  $nextAction
     */
    public function __construct(
        public string $id,
        public int $amount,
        public string $currency,
        public array $details,
        public string $status,
        public int $attempt,
        public ?string $method,
        public ?string $locale,
        public ?int $startedAt,
        public ?string $paymentId,
        public ?string $lastPaymentId,
        public ?string $provider,
        public ?array $nextAction,
        public bool $cameBack,
        public ?string $declined,
        public ?string $paidWith,
        public int $captured,
        public int $refunded,
        public int $createdAt,
        public ?int $paidAt,
    ) {}

    public static function fromRow(object $row): self
    {
        return new self(
            id: $row->id,
            amount: (int) $row->amount,
            currency: $row->currency,
            details: json_decode($row->details, true, flags: JSON_THROW_ON_ERROR),
            status: $row->status,
            attempt: (int) $row->attempt,
            method: $row->method,
            locale: $row->locale,
            startedAt: $row->started_at === null ? null : (int) $row->started_at,
            paymentId: $row->payment_id,
            lastPaymentId: $row->last_payment_id,
            provider: $row->provider,
            nextAction: $row->next_action === null ? null : json_decode($row->next_action, true, flags: JSON_THROW_ON_ERROR),
            cameBack: (bool) $row->came_back,
            declined: $row->declined,
            paidWith: $row->paid_with,
            captured: (int) $row->captured,
            refunded: (int) $row->refunded,
            createdAt: (int) $row->created_at,
            paidAt: $row->paid_at === null ? null : (int) $row->paid_at,
        );
    }

    /** The customer can still be led back to the payment page, instead of to a second one. */
    public function pageIsOpen(): bool
    {
        return $this->nextAction !== null && ! $this->cameBack && time() - (int) $this->startedAt < self::PAGE_OPEN;
    }
}
