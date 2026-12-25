<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Checkout\Checkout;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

/** What has to happen even if nobody opens a page. Laravel's scheduler runs it every minute. */
final class RunJobs extends Command
{
    protected $signature = 'checkout:run-jobs';

    protected $description = 'Ships paid orders and settles open ones';

    public function handle(Checkout $checkout): int
    {
        $checkout->settleOpenOrders();
        $checkout->shipPaidOrders($this->ship(...));

        return self::SUCCESS;
    }

    /** Replace this. It has to be safe to repeat: give the order number to the warehouse and to the e-mail service as their key. */
    private function ship(string $id): void
    {
        Log::info("Ship $id");
    }
}
