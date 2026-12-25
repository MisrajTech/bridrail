<?php

// The scenario every client passes, against a real gateway: node scripts/test-clients.mjs php

declare(strict_types=1);

use Bridrail\Client;
use Bridrail\PaymentException;
use Bridrail\PaymentStatus;
use Bridrail\Webhook;
use Bridrail\WebhookException;

spl_autoload_register(static function (string $class): void {
    $file = __DIR__ . '/../src/' . strtr(substr($class, strlen('Bridrail\\')), '\\', '/') . '.php';
    if (is_file($file)) {
        require $file;
    }
});
set_error_handler(static fn (int $level, string $message) => throw new ErrorException($message));

function check(bool $condition, string $what): void
{
    if (!$condition) {
        fwrite(STDERR, "FAILED: $what\n");
        exit(1);
    }
}
function fails(string $code, callable $work): PaymentException
{
    try {
        $work();
    } catch (PaymentException $error) {
        check($error->errorCode === $code, "expected $code, got {$error->errorCode}: {$error->getMessage()}");
        return $error;
    }
    check(false, "expected $code");
}

$client = new Client();
$run = getenv('BRIDRAIL_RUN') . '-php';

check(in_array('moyasar', array_column($client->listProviders(['country' => 'SA', 'paymentMethod' => 'mada', 'configured' => false])['providers'], 'id'), true), 'discovers');
$simulation = $client->simulatePayment(['amount' => 15000, 'currency' => 'SAR', 'reference' => "$run-s", 'customer' => ['firstName' => 'Noura']]);
check($simulation['accepted'] && $simulation['provider'] === 'mock' && $simulation['policy']['decision'] === 'allowed', 'simulates');

$order = ['amount' => 15000, 'currency' => 'SAR', 'reference' => "$run-1", 'description' => 'طلب رقم ١'];
$created = $client->createPayment($order);
check(PaymentStatus::from($created['status']) === PaymentStatus::RequiresAction && str_starts_with($created['nextAction']['url'], 'https://'), 'creates');
$again = $client->createPayment($order);
check($again['id'] === $created['id'] && $again['replayed'], 'replays');
check($client->getPayment(['paymentId' => $created['id']])['status'] === 'succeeded', 'retrieves');
check($client->refundPayment(['paymentId' => $created['id'], 'amount' => 5000])['amount'] === 5000, 'refunds');
$held = $client->createPayment(['capture' => false, 'reference' => "$run-2"] + $order);
check($client->capturePayment(['paymentId' => $held['id'], 'amount' => 10000])['amount'] === 10000, 'captures');
check($client->checkConfiguration()['environment'] === 'sandbox', 'sends an operation without input');

check(fails('invalid_request', static fn () => $client->createPayment(['amount' => 0] + $order))->status === 400, 'status');
$lost = fails('ambiguous_outcome', static fn () => $client->createPayment(['amount' => 15092, 'reference' => "$run-3"] + $order));
check($lost->outcome === 'unknown' && $lost->nextStep !== null, 'outcome');
$agent = new Client(key: getenv('BRIDRAIL_AGENT_KEY'));
fails('limit_exceeded', static fn () => $agent->createPayment(['reference' => "$run-4"] + $order));
$nobody = new Client('http://127.0.0.1:1', 'k');
check(fails('gateway_unreachable', static fn () => $nobody->createPayment($order))->outcome === 'unknown', 'unreachable');
check(fails('gateway_unreachable', static fn () => $nobody->getPayment(['paymentId' => 'x']))->outcome === 'not_processed', 'unreachable read');
check(!str_contains(print_r($client, true), getenv('BRIDRAIL_KEY')), 'hides the key');

$secret = 'forwarding-secret-0123456789';
$body = '{"id":"evt-1","type":"payment.succeeded","provider":"mock","payment":{"id":"mock:1","provider":"mock","status":"succeeded","description":"طلب"}}';
$signature = 't=1767225600,v1=64a9b17233609d67bd0789adad1cb2725e4a53622c70a46c76c8f82c2045dc8f';
$now = 1767225700;
check(Webhook::verify($body, $signature, $secret, now: $now)['type'] === 'payment.succeeded', 'verifies');
foreach ([[$body . ' ', $signature, $now], [$body, $signature, $now + 3600], [$body, null, $now], [$body, 't=1,v1=0', $now], [$body, $signature . "\n", $now], [$body, str_replace('5600', '5601', $signature), $now]] as [$content, $claimed, $time]) {
    try {
        Webhook::verify($content, $claimed, $secret, now: $time);
        check(false, 'accepted a webhook that is not genuine');
    } catch (WebhookException) {
    }
}
try {
    Webhook::verify($body, $signature, '');
    check(false, 'accepted an empty secret');
} catch (InvalidArgumentException) {
}
echo "ok\n";
