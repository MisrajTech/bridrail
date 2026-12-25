<?php

declare(strict_types=1);

namespace Bridrail\Laravel;

use Closure;
use Bridrail\Webhook;
use Bridrail\WebhookException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Middleware for the webhook route. The event is then in `$request->attributes->get('payment_event')`. */
final class VerifyWebhook
{
    public function handle(Request $request, Closure $next): Response
    {
        try {
            $event = Webhook::verify($request->getContent(), $request->header(Webhook::HEADER), (string) config('services.bridrail.webhook_secret'));
        } catch (WebhookException $error) {
            abort(401, $error->getMessage());
        }
        $request->attributes->set('payment_event', $event);
        return $next($request);
    }
}
