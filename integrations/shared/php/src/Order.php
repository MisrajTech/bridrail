<?php

declare(strict_types=1);

namespace Bridrail\Shop;

/** What the shop says about an order, read from its own database at the moment of asking. Nothing here comes from a browser. */
final class Order
{
    /** @param array<string, mixed> $details Customer, address, items, language: whatever else createPayment takes. */
    public function __construct(
        public readonly string $id,
        /** What the provider sees and sends back. The same for every attempt at this order. */
        public readonly string $reference,
        public readonly int $amount,
        public readonly string $currency,
        public readonly bool $paid,
        public readonly array $details = [],
        /** The payment the shop itself has on the order, if it is paid: its id, or the provider's transaction. */
        public readonly ?string $paidBy = null,
    ) {
    }
}
