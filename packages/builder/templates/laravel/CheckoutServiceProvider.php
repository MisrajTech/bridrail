<?php

declare(strict_types=1);

namespace App\Checkout;

use Bridrail\Client;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\ServiceProvider;

/** Puts the checkout together. Add this class to bootstrap/providers.php. */
final class CheckoutServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // Where the client's own provider and its webhook middleware look.
        config(['services.bridrail' => config('checkout.gateway')]);
        $this->app->singleton(Checkout::class, fn ($app): Checkout => new Checkout(
            $app->make(Orders::class),
            $app->make(Client::class),
            config('checkout.settings'),
            config('checkout.url'),
            config('checkout.test_mode'),
        ));
    }

    public function boot(): void
    {
        $this->loadRoutesFrom(base_path('routes/checkout.php'));
        $this->callAfterResolving(Schedule::class, function (Schedule $schedule): void {
            $schedule->command('checkout:run-jobs')->everyMinute()->withoutOverlapping();
        });
    }
}
