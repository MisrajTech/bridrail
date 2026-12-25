<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('checkout_orders', function (Blueprint $table): void {
            $table->string('id', 64)->primary();
            // Whole minor units: 15000 is SAR 150.00 and KWD 15.000.
            $table->unsignedBigInteger('amount');
            $table->string('currency', 3);
            // The customer, the addresses and the lines, in the words of the gateway.
            $table->text('details');
            $table->string('status', 12)->default('open')->index();
            $table->unsignedSmallInteger('attempt')->default(1);
            $table->string('method', 20)->nullable();
            $table->string('locale', 2)->nullable();
            $table->unsignedBigInteger('started_at')->nullable();
            $table->string('payment_id')->nullable();
            $table->string('last_payment_id')->nullable();
            $table->string('provider', 40)->nullable();
            $table->text('next_action')->nullable();
            $table->boolean('came_back')->default(false);
            $table->string('declined', 40)->nullable();
            $table->string('paid_with')->nullable();
            $table->unsignedBigInteger('captured')->default(0);
            $table->unsignedBigInteger('refunded')->default(0);
            $table->boolean('to_ship')->default(false);
            $table->unsignedBigInteger('created_at')->index();
            $table->unsignedBigInteger('paid_at')->nullable();
        });
        Schema::create('checkout_refunds', function (Blueprint $table): void {
            $table->string('order_id', 64);
            $table->unsignedSmallInteger('number');
            $table->unsignedBigInteger('amount');
            $table->string('status', 12);
            $table->primary(['order_id', 'number']);
        });
        // What a person has to look at.
        Schema::create('checkout_reviews', function (Blueprint $table): void {
            $table->string('order_id', 64);
            $table->string('payment_id');
            $table->string('reason', 100);
            $table->unsignedBigInteger('created_at');
            $table->primary(['order_id', 'payment_id', 'reason']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('checkout_reviews');
        Schema::dropIfExists('checkout_refunds');
        Schema::dropIfExists('checkout_orders');
    }
};
