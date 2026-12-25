<?php

declare(strict_types=1);

namespace Bridrail\Shop;

/** Amounts between a shop's decimal text and the whole minor units the gateway takes. Works on digits, never through a float. */
final class Money
{
    /** ISO 4217 digits, the same table as the SDK's. Three for the dinars and the Omani rial. */
    private const DIGITS = [
        'SAR' => 2, 'AED' => 2, 'QAR' => 2, 'EGP' => 2, 'TRY' => 2, 'LBP' => 2, 'SYP' => 2, 'YER' => 2, 'ILS' => 2, 'MAD' => 2, 'DZD' => 2, 'IRR' => 2,
        'KWD' => 3, 'BHD' => 3, 'OMR' => 3, 'JOD' => 3, 'IQD' => 3, 'TND' => 3, 'LYD' => 3,
        'USD' => 2, 'EUR' => 2, 'GBP' => 2, 'CHF' => 2, 'INR' => 2, 'PKR' => 2, 'JPY' => 0,
    ];

    public static function knows(string $currency): bool
    {
        return isset(self::DIGITS[$currency]);
    }

    public static function digits(string $currency): int
    {
        return self::DIGITS[$currency] ?? throw new \InvalidArgumentException("The currency $currency is not in the table");
    }

    /**
     * "150.00" SAR is 15000, "1.250" KWD is 1250. Shops keep more decimals than the currency has ("150.0000"): zeros
     * there are dropped, and anything else is refused, because then the shop shows another total than it would charge.
     */
    public static function toMinor(string|int|float $amount, string $currency): int
    {
        $digits = self::digits($currency);
        // A shop that hands over a float has already lost the text. Six decimals bring back what it printed.
        $text = is_float($amount) ? number_format($amount, 6, '.', '') : trim((string) $amount);
        if (preg_match('/\A(\d{1,14})(?:\.(\d+))?\z/', $text, $match) !== 1) {
            throw new \InvalidArgumentException("\"$text\" is not an amount");
        }
        $fraction = rtrim($match[2] ?? '', '0');
        if (strlen($fraction) > $digits) {
            throw new \InvalidArgumentException("$text $currency has more decimals than the currency. Set the shop to $digits decimals");
        }
        return (int) ($match[1] . str_pad($fraction, $digits, '0'));
    }

    public static function toDecimal(int $minor, string $currency): string
    {
        $digits = self::digits($currency);
        $text = str_pad((string) abs($minor), $digits + 1, '0', STR_PAD_LEFT);
        return ($minor < 0 ? '-' : '') . ($digits === 0 ? $text : substr($text, 0, -$digits) . '.' . substr($text, -$digits));
    }
}
