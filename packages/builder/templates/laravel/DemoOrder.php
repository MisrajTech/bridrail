<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Checkout\Orders;
use Illuminate\Console\Command;

final class DemoOrder extends Command
{
    protected $signature = 'checkout:demo-order';

    protected $description = 'Makes one order to try the checkout with, and prints its address';

    public function handle(Orders $orders): int
    {
        $id = $orders->create(__AMOUNT__, '__CURRENCY__', [
            'items' => [['name' => 'Test item', 'quantity' => 1, 'unitAmount' => __AMOUNT__, 'category' => 'Other']],
            // Made up. Your shop sends the customer's own.
            'customer' => ['firstName' => 'Test', 'lastName' => 'Customer', 'email' => 'test@example.com', 'phone' => '__PHONE__', 'registeredAt' => '2025-01-01'],
            'billing' => ['line1' => 'Test Street 1', 'city' => 'Test City', 'postalCode' => '12211', 'country' => '__COUNTRY__'],
        ]);
        $this->line(config('checkout.url')."/orders/$id");

        return self::SUCCESS;
    }
}
