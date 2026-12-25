<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Checkout\Checkout;
use App\Checkout\Order;
use App\Checkout\Orders;
use App\Http\Controllers\StaffController;
use Bridrail\Client;
use DomainException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use RuntimeException;
use Tests\TestCase;

/**
 * The whole life of an order, against a gateway of its own that only knows the practice provider "mock":
 *
 *     npm test --prefix gateway
 *
 * It takes no money and contacts nobody. The last two digits of an amount choose what happens: 01 declines, 92 never
 * answers, and anything else is paid.
 */
final class CheckoutTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        // The practice provider only has cards.
        config(['checkout.settings.methods' => [['id' => 'card', 'includes' => []]], 'checkout.settings.country' => '__TEST_COUNTRY__']);
    }

    private function newOrder(int $amount = __AMOUNT__): string
    {
        return $this->app->make(Orders::class)->create($amount, '__TEST_CURRENCY__', ['items' => [['name' => 'Test item', 'quantity' => 1, 'unitAmount' => $amount]]]);
    }

    private function found(string $id): Order
    {
        return $this->app->make(Orders::class)->find($id) ?? throw new RuntimeException("No order $id");
    }

    /** @return array<string, mixed> */
    private function pay(string $id, int $status = 200): array
    {
        return $this->postJson('/api/checkout/pay', ['order' => $id, 'method' => 'card', 'locale' => 'en'])->assertStatus($status)->json();
    }

    /** @return list<string> */
    private function shipped(): array
    {
        $sent = [];
        $this->app->make(Checkout::class)->shipPaidOrders(function (string $id) use (&$sent): void {
            $sent[] = $id;
        });

        return $sent;
    }

    public function test_pay_come_back_and_ship_once(): void
    {
        $id = $this->newOrder();
        $session = $this->getJson("/api/checkout/session?order=$id")->assertStatus(200)->json();
        $this->assertSame(['open', __AMOUNT__, true], [$session['status'], $session['order']['amount'], $session['testMode']]);
        $this->assertSame('redirect', $this->pay($id)['next']['type']);
        $this->get("/api/checkout/return?order=$id")->assertStatus(303)->assertHeader('Location', config('checkout.url')."/orders/$id");
        $this->assertSame(['paid', __AMOUNT__], [$this->found($id)->status, $this->found($id)->captured]);

        $this->app->make(Checkout::class)->shipPaidOrders(fn () => throw new RuntimeException('warehouse down'));
        $this->assertSame([$id], $this->shipped(), 'it stayed on the list');
        $this->assertSame([], $this->shipped(), 'and is shipped once');
        $this->assertSame(['status' => 'paid'], $this->pay($id), 'a paid order cannot be paid again');
    }

    public function test_the_amount_comes_from_the_order(): void
    {
        $id = $this->newOrder();
        $this->postJson('/api/checkout/pay', ['order' => $id, 'method' => 'card', 'amount' => 1])->assertStatus(409);
        $this->assertNull($this->found($id)->startedAt);
    }

    public function test_only_one_caller_may_start_a_payment(): void
    {
        $id = $this->newOrder();
        $orders = $this->app->make(Orders::class);
        $order = $this->found($id);
        $this->assertNotNull($orders->claimAttempt($order, 'card', 'en'));
        $this->assertNull($orders->claimAttempt($order, 'card', 'en'));
        $this->pay($id, 409);
    }

    public function test_a_lost_answer(): void
    {
        $id = $this->newOrder(__LOST__);
        $this->assertSame(['status' => 'unresolved'], $this->pay($id));
        $this->assertSame(['status' => 'unresolved'], $this->pay($id), 'nobody may pay again');
        $this->assertSame(1, $this->found($id)->attempt);
        $this->assertSame([], $this->shipped());
        $this->assertCount(1, $this->app->make(Orders::class)->reviews());
    }

    public function test_a_declined_card_can_be_tried_again(): void
    {
        $id = $this->newOrder(__DECLINED__);
        $this->pay($id);
        $this->get("/api/checkout/return?order=$id");
        $order = $this->found($id);
        $this->assertSame(['failed', 2, null], [$order->status, $order->attempt, $order->paymentId]);
        $this->assertSame('open', $this->pay($id)['status']);
    }

    public function test_webhooks(): void
    {
        $id = $this->newOrder();
        $this->pay($id);
        // Spaces that a parser would not give back.
        $body = json_encode(['id' => 'event-1', 'type' => 'payment.succeeded', 'provider' => 'mock', 'payment' => ['id' => $this->found($id)->paymentId]], JSON_PRETTY_PRINT);
        $deliver = function (string $secret) use ($body): int {
            $signature = sprintf('t=%d,v1=%s', $now = time(), hash_hmac('sha256', "$now.$body", $secret));

            return $this->call('POST', '/api/checkout/webhook', server: ['CONTENT_TYPE' => 'application/json', 'HTTP_X_BRIDRAIL_SIGNATURE' => $signature], content: $body)->getStatusCode();
        };
        $this->assertSame(401, $deliver('somebody-elses-secret'));
        $this->assertSame('open', $this->found($id)->status);
        $this->assertSame([204, 204], [$deliver(config('checkout.gateway.webhook_secret')), $deliver(config('checkout.gateway.webhook_secret'))]);
        $this->assertSame('paid', $this->found($id)->status);
        $this->assertSame([$id], $this->shipped());
    }

    public function test_another_amount_goes_to_a_person(): void
    {
        $id = $this->newOrder();
        $gateway = $this->app->make(Client::class);
        $payment = $gateway->createPayment(['amount' => 100, 'currency' => '__TEST_CURRENCY__', 'reference' => $id]);
        $this->app->make(Checkout::class)->settle($id, $gateway->getPayment(['paymentId' => $payment['id']]));
        $this->assertSame('unresolved', $this->found($id)->status);
        $this->assertSame([], $this->shipped());
    }

    public function test_refunds_are_sent_once_and_never_exceed_what_was_taken(): void
    {
        $id = $this->newOrder();
        $checkout = $this->app->make(Checkout::class);
        $refused = function (callable $refund): string {
            try {
                $refund();
            } catch (DomainException $error) {
                return $error->getMessage();
            }

            return 'accepted';
        };
        $this->assertSame('Only a paid order can be refunded', $refused(fn () => $checkout->refund($id, 1)));
        $this->pay($id);
        $this->get("/api/checkout/return?order=$id");
        $this->assertSame(['number' => 1, 'amount' => 1000, 'status' => 'succeeded'], $checkout->refund($id, 1, 1000));
        $this->assertSame('succeeded', $checkout->refund($id, 1, 1000)['status']);
        $this->assertSame(1000, $this->found($id)->refunded);
        $this->assertStringContainsString('is left', $refused(fn () => $checkout->refund($id, 2, __AMOUNT__)));
        $checkout->refund($id, 2);
        $this->assertSame('refunded', $this->found($id)->status);
        $this->assertSame([], $this->shipped(), 'a refunded order is not shipped');
    }

    public function test_the_staff_pages_are_closed(): void
    {
        $id = $this->newOrder();
        $this->getJson('/api/staff/orders')->assertStatus(403);
        $rows = StaffController::rows($this->app->make(Orders::class)->latest('open', StaffController::since('today')));
        $this->assertSame([$id], array_column($rows, 'reference'));
    }
}
