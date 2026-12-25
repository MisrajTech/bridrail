<?php

declare(strict_types=1);

namespace Bridrail;

/** What went wrong, and what to do now. */
final class PaymentException extends \RuntimeException
{
    public readonly string $errorCode;
    /** "unknown" means the money may have moved. Do not pay again; look first. */
    public readonly string $outcome;
    public readonly bool $retryable;
    public readonly ?string $nextStep;
    public readonly ?string $approvalRequest;

    /** @param array<string, mixed> $details */
    public function __construct(public readonly int $status, public readonly array $details)
    {
        parent::__construct((string) ($details['message'] ?? 'Unknown error'));
        $this->errorCode = (string) ($details['code'] ?? 'unknown_error');
        $this->outcome = (string) ($details['outcome'] ?? ($status >= 400 && $status < 500 ? 'not_processed' : 'unknown'));
        $this->retryable = (bool) ($details['retryable'] ?? false);
        $this->nextStep = $details['nextStep'] ?? null;
        $this->approvalRequest = $details['approvalRequest'] ?? null;
    }
}
