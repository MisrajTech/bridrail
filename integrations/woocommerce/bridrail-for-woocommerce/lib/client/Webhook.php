<?php

declare(strict_types=1);

namespace Bridrail;

final class Webhook
{
    public const HEADER = 'X-Bridrail-Signature';

    /**
     * The event the gateway forwarded, or a WebhookException. Pass the body exactly as it arrived. Handle
     * each event id once: providers deliver again.
     *
     * @return array{id: string, type: string, provider: string, payment?: array<string, mixed>, refund?: array<string, mixed>}
     */
    public static function verify(string $body, ?string $signature, #[\SensitiveParameter] string $secret, int $tolerance = 300, ?int $now = null): array
    {
        if (strlen($secret) < 16) {
            throw new \InvalidArgumentException('The webhook secret must have at least 16 characters');
        }
        if (preg_match('/\At=(\d{1,12}),v1=([0-9a-f]{64})\z/', $signature ?? '', $match) !== 1) {
            throw new WebhookException('The signature is missing or malformed');
        }
        if (!hash_equals(hash_hmac('sha256', "{$match[1]}.$body", $secret), $match[2])) {
            throw new WebhookException('The signature does not match');
        }
        if (abs(($now ?? time()) - (int) $match[1]) > $tolerance) {
            throw new WebhookException('The webhook is too old');
        }
        return json_decode($body, true, flags: JSON_THROW_ON_ERROR);
    }
}
