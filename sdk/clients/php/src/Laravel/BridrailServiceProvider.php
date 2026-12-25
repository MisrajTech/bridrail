<?php

declare(strict_types=1);

namespace Bridrail\Laravel;

use Bridrail\Client;
use Illuminate\Support\ServiceProvider;

/** Lets Laravel inject the client. Set `bridrail` in config/services.php to url, key and webhook_secret. */
final class BridrailServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(Client::class, static fn (): Client => new Client(config('services.bridrail.url'), config('services.bridrail.key')));
    }
}
