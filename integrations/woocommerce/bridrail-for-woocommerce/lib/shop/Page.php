<?php

declare(strict_types=1);

namespace Bridrail\Shop;

/** The step between the shop and the provider, for the providers that a plain redirect does not reach. */
final class Page
{
    /**
     * A small page that posts the fields a provider asks for (form), or opens its card form (widget). For a redirect, send
     * the customer to the address instead.
     *
     * @param array<string, mixed> $next
     */
    public static function render(array $next, string $returnUrl, string $language = 'en'): string
    {
        $safe = static fn (string $text): string => htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $arabic = str_starts_with($language, 'ar');
        [$title, $button] = $arabic ? ['ننقلك إلى صفحة الدفع', 'متابعة'] : ['Taking you to the payment page', 'Continue'];
        $body = '';
        if ($next['type'] === 'form') {
            foreach ($next['fields'] ?? [] as $name => $value) {
                $body .= '<input type="hidden" name="' . $safe((string) $name) . '" value="' . $safe((string) $value) . '">';
            }
            $body = '<form id="pay" method="post" action="' . $safe($next['url']) . '">' . $body . '<button>' . $button . '</button></form><script>document.getElementById("pay").submit()</script>';
        } elseif ($next['type'] === 'widget' && !isset($next['form'])) {
            $integrity = isset($next['integrity']) ? ' integrity="' . $safe($next['integrity']) . '" crossorigin="anonymous"' : '';
            $title = $arabic ? 'ادفع ببطاقتك' : 'Pay with your card';
            $body = '<form class="paymentWidgets" action="' . $safe($returnUrl) . '" data-brands="' . $safe($next['brands'] ?? '') . '"></form><script src="' . $safe($next['scriptUrl']) . '"' . $integrity . '></script>';
        } else {
            throw new \InvalidArgumentException("This page cannot show a {$next['type']}");
        }
        return '<!doctype html><html lang="' . ($arabic ? 'ar" dir="rtl' : 'en') . '"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="referrer" content="origin"><title>' . $title . '</title><style>body{font:17px/1.6 system-ui;max-width:460px;margin:12vh auto;padding:0 20px}button{font:inherit;padding:10px 20px}</style><h1>' . $title . '</h1>' . $body . '</html>';
    }
}
