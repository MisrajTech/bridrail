<?php

// The money rules against the real gateway: node testing/run.mjs -- php shared/php/tests/run.php

declare(strict_types=1);

use Bridrail\Client;
use Bridrail\Shop\{Busy, Money, Order, Page, Store, Till};

spl_autoload_register(static function (string $class): void {
    $shop = 'Bridrail\\Shop\\';
    $file = str_starts_with($class, $shop) ? __DIR__ . '/../src/' . substr($class, strlen($shop)) . '.php' : __DIR__ . '/../../../../sdk/clients/php/src/' . substr($class, strlen('Bridrail\\')) . '.php';
    if (is_file($file)) {
        require $file;
    }
});
set_error_handler(static fn (int $level, string $message) => throw new ErrorException($message));

$checks = 0;
function same(mixed $expected, mixed $actual, string $what): void
{
    global $checks;
    $checks += 1;
    if ($expected !== $actual) {
        fwrite(STDERR, "FAILED: $what\n  expected " . json_encode($expected) . "\n  got      " . json_encode($actual) . "\n");
        exit(1);
    }
}
function test(string $path, array $input = []): array
{
    $answer = file_get_contents(getenv('BRIDRAIL_URL') . "/__test/$path", false, stream_context_create(['http' => ['method' => 'POST', 'content' => json_encode((object) $input), 'header' => 'content-type: application/json', 'ignore_errors' => true]]));
    return json_decode($answer, true) ?? [];
}

/** A shop in a directory: one file for each order, and flock() as its lock. */
final class Files implements Store
{
    public function __construct(private string $directory)
    {
    }
    public function put(string $id, int $amount, string $currency = 'SAR', array $details = ['returnUrl' => 'https://shop.example/back', 'description' => 'Order']): void
    {
        $this->write($id, ['amount' => $amount, 'currency' => $currency, 'details' => $details, 'paid' => 0, 'state' => 'new', 'notes' => [], 'refunded' => [], 'ledger' => []]);
    }
    public function read(string $id): array
    {
        return json_decode(file_get_contents("$this->directory/$id.json"), true);
    }
    public function write(string $id, array $order): void
    {
        file_put_contents("$this->directory/$id.json", json_encode($order));
    }
    private function edit(string $id, callable $change): void
    {
        $order = $this->read($id);
        $change($order);
        $this->write($id, $order);
    }
    public function locked(string $id, callable $work): mixed
    {
        $file = fopen("$this->directory/$id.lock", 'c');
        for ($tries = 0; !flock($file, LOCK_EX | LOCK_NB); $tries += 1) {
            $tries < 200 ? usleep(20_000) : throw new Busy('busy');
        }
        try {
            return $work();
        } finally {
            flock($file, LOCK_UN);
        }
    }
    public function order(string $id): ?Order
    {
        if (!is_file("$this->directory/$id.json")) {
            return null;
        }
        $order = $this->read($id);
        return new Order($id, "T-$id", $order['amount'], $order['currency'], $order['paid'] > 0, $order['details'], $order['by'] ?? null);
    }
    public function idOf(string $reference): ?string
    {
        return str_starts_with($reference, 'T-') && is_file("$this->directory/" . substr($reference, 2) . '.json') ? substr($reference, 2) : null;
    }
    public function idOfPayment(string $paymentId): ?string
    {
        foreach (glob("$this->directory/*.json") as $file) {
            if (in_array($paymentId, array_column($this->read(basename($file, '.json'))['ledger']['attempts'] ?? [], 'id'), true)) {
                return basename($file, '.json');
            }
        }
        return null;
    }
    public function load(string $id): array
    {
        return $this->read($id)['ledger'];
    }
    public function save(string $id, array $ledger): void
    {
        $this->edit($id, static function (array &$order) use ($ledger) { $order['ledger'] = $ledger; });
    }
    public bool $broken = false;
    public function paid(string $id, array $payment, array $ledger): void
    {
        if ($this->broken) {
            throw new RuntimeException('The database is gone');
        }
        $this->edit($id, static function (array &$order) use ($ledger, $payment) { $order['ledger'] = $ledger; $order['paid'] += 1; $order['state'] = 'to_ship'; $order['by'] = $payment['id']; });
    }
    public function state(string $id, string $state): void
    {
        $this->edit($id, static function (array &$order) use ($state) { $order['state'] = $state; });
    }
    public function note(string $id, string $text, bool $urgent = false): void
    {
        $this->edit($id, static function (array &$order) use ($text) { $order['notes'][] = $text; });
    }
    public function refunded(string $id, array $refund): void
    {
        $this->edit($id, static function (array &$order) use ($refund) { $order['refunded'][] = $refund['status']; });
    }
}

$directory = sys_get_temp_dir() . '/bridrail-till-' . bin2hex(random_bytes(4));
mkdir($directory);
$shop = new Files($directory);
$clock = time();
$till = new Till(new Client(), $shop, static function () use (&$clock): int { return $clock; });
$secret = (string) getenv('WEBHOOK_FORWARD_SECRET');
$sign = static fn (string $body, ?int $at = null): string => 't=' . ($at ??= time()) . ',v1=' . hash_hmac('sha256', "$at.$body", $secret);
$status = static fn (string $id, int $at = 0): string => $till->ledger($id)['attempts'][$at]['status'];

// Amounts, on the digits.
same(15000, Money::toMinor('150.0000', 'SAR'), 'two decimals');
same(1250, Money::toMinor('1.25', 'KWD'), 'three decimals');
same(19, Money::toMinor(0.19, 'SAR'), 'a float that is not exactly 0.19');
same(1999, Money::toMinor(19.99, 'SAR'), '19.99 is not 1998');
same('1.250', Money::toDecimal(1250, 'KWD'), 'back to text');
same('-0.05', Money::toDecimal(-5, 'SAR'), 'below one');
foreach ([['1.005', 'SAR'], ['-1', 'SAR'], ['1,000', 'SAR'], ['1', 'XXX'], ['', 'SAR']] as [$amount, $currency]) {
    try {
        Money::toMinor($amount, $currency);
        same('refused', "$amount $currency", 'an amount that must be refused');
    } catch (InvalidArgumentException) {
    }
}

// Paid once, however often it is told.
$shop->put('1', 15000);
$pay = $till->pay('1');
same('open', $pay['state'], 'a payment page');
same('T-1-1', $till->ledger('1')['attempts'][0]['key'], 'a key of its own');
same(false, isset($till->ledger('1')['attempts'][0]['request']), 'the details of the customer are not kept');
$payment = $till->ledger('1')['attempts'][0]['id'];
$body = json_encode(['id' => 'evt-1', 'type' => 'payment.succeeded', 'provider' => 'mock', 'payment' => ['id' => $payment, 'reference' => 'T-1', 'status' => 'succeeded']]);
same([401, 'not_genuine'], $till->webhook($body . ' ', $sign($body), $secret), 'a changed body');
same([401, 'not_genuine'], $till->webhook($body, null, $secret), 'no signature');
same([401, 'not_genuine'], $till->webhook($body, $sign($body, time() - 3600), $secret), 'an old one');
same(0, $shop->read('1')['paid'], 'none of them paid the order');
$shop->broken = true;
try {
    $till->webhook($body, $sign($body), $secret);
    same('thrown', 'swallowed', 'a shop that cannot write');
} catch (RuntimeException) {
}
$shop->broken = false;
same([200, 'handled'], $till->webhook($body, $sign($body), $secret), 'delivered again after the failure');
same([200, 'duplicate'], $till->webhook($body, $sign($body), $secret), 'the same event');
same('paid', $till->settle('1'), 'the customer comes back');
same(['state' => 'paid'], $till->pay('1'), 'paying again');
same([1, 'to_ship'], [$shop->read('1')['paid'], $shop->read('1')['state']], 'once');
same([200, 'not_ours'], $till->webhook($other = str_replace('T-1', 'X-9', $body), $sign($other), $secret), 'an order of another system');

// An event cannot say that an order is paid. Only the gateway can.
$shop->put('2', 20001);
$till->pay('2');
$id = $till->ledger('2')['attempts'][0]['id'];
$lie = json_encode(['id' => 'evt-2', 'type' => 'payment.succeeded', 'provider' => 'mock', 'payment' => ['id' => $id, 'reference' => 'T-2', 'status' => 'succeeded', 'amount' => 20001, 'currency' => 'SAR']]);
same([200, 'handled'], $till->webhook($lie, $sign($lie), $secret), 'handled');
same([0, 'failed'], [$shop->read('2')['paid'], $shop->read('2')['state']], 'the bank had declined it');
// Another order's payment, with this order's reference.
$theft = json_encode(['id' => 'evt-3', 'type' => 'payment.succeeded', 'provider' => 'mock', 'payment' => ['id' => $payment, 'reference' => 'T-2']]);
$till->webhook($theft, $sign($theft), $secret);
same([0, 1], [$shop->read('2')['paid'], count($till->ledger('2')['attempts'])], 'the payment of another order counts for nothing here');
same('open', $till->pay('2')['state'], 'after a refusal the customer may try again');
same('T-2-2', $till->ledger('2')['attempts'][1]['key'], 'with a new key');

// The answer is lost on the way: the same question is asked again, and there is one payment.
$shop->put('3', 30000);
test('reset');
test('fault', ['route' => 'create', 'mode' => 'answer-lost']);
same('checking', $till->pay('3')['state'], 'nobody knows');
same(['asking', 'unresolved'], [$status('3'), $shop->read('3')['state']], 'and it is written down');
same('paid', $till->settle('3'), 'asked again with the same key');
$creates = array_values(array_filter(test('calls')['calls'], static fn (array $call): bool => $call['route'] === 'create'));
same([2, 1], [count($creates), count(array_unique(array_map('json_encode', $creates)))], 'the second question was the first, to the letter');
same(1, count($till->ledger('3')['attempts']), 'one attempt');
// Never arrived at all.
$shop->put('4', 40000);
test('fault', ['route' => 'create', 'mode' => 'never-arrived', 'times' => 2]);
same('checking', $till->pay('4')['state'], 'the gateway is away');
same('checking', $till->pay('4')['state'], 'still away, and no second attempt');
same(1, count($till->ledger('4')['attempts']), 'one attempt still');
$till->settle('4');
same('paid', $till->settle('4'), 'it is back');
// Two days later the gateway has forgotten the key, so the same question could make a second payment.
$shop->put('5', 50000);
test('fault', ['route' => 'create', 'mode' => 'answer-lost']);
$till->pay('5');
$clock += 2 * 86400;
test('reset');
same('checking', $till->settle('5'), 'two days later');
same(['lost', 0], [$status('5'), test('calls')['changes']], 'nothing is sent any more');
same('checking', $till->pay('5')['state'], 'and nobody can pay again');
same(1, $till->release('5', 'Noura'), 'until a person has looked');
same('open', $till->pay('5')['state'], 'then the customer goes on');
$clock = time();

// The provider gave no answer. This never leads to another payment.
$shop->put('6', 60092);
same('checking', $till->pay('6')['state'], 'ambiguous');
same(['lost', 'unresolved'], [$status('6'), $shop->read('6')['state']], 'unresolved');
same(true, str_contains($shop->read('6')['notes'][0], 'T-6'), 'the shop is told what to look for');
test('reset');
same('checking', $till->pay('6')['state'], 'the customer presses again');
same(0, test('calls')['changes'], 'nothing is sent');
// Its webhook names the order, and that settles it.
$made = (new Client())->createPayment(['amount' => 60092 - 92, 'currency' => 'SAR', 'reference' => 'T-6', 'idempotencyKey' => 'elsewhere']);
$shop->write('6', ['amount' => 60000] + $shop->read('6'));
$late = json_encode(['id' => 'evt-6', 'type' => 'payment.succeeded', 'provider' => 'mock', 'payment' => ['id' => $made['id'], 'reference' => 'T-6']]);
same([200, 'handled'], $till->webhook($late, $sign($late), $secret), 'the webhook of a payment whose id was never learned');
same([1, 'paid', 1], [$shop->read('6')['paid'], $status('6'), count($till->ledger('6')['attempts'])], 'takes the place of the lost attempt');

// The provider is down before it accepts anything: nothing happened, and trying again is safe.
$shop->put('7', 70091, 'SAR', ['returnUrl' => 'https://shop.example/back', 'provider' => 'mock']);
same('failed', $till->pay('7')['state'], 'refused for certain');
same('closed', $status('7'), 'closed');

// The bank thinks about it.
$shop->put('8', 80002);
$till->pay('8');
same(['checking', 'waiting'], [$till->settle('8'), $shop->read('8')['state']], 'held for review');
same('checking', $till->pay('8')['state'], 'no second payment meanwhile');

// The total changed after the page was opened, and the customer paid the old one.
$shop->put('9', 90000);
$till->pay('9');
$shop->write('9', ['amount' => 95000] + $shop->read('9'));
same('checking', $till->settle('9'), 'not this order\'s total');
same(['wrong', 0], [$status('9'), $shop->read('9')['paid']], 'not paid, and nobody ships');
same(true, str_contains($shop->read('9')['notes'][0], '900.00 SAR'), 'the shop is told');

// Pay later: reserved, then taken, once. The practice provider keeps real state from here on.
$details = ['returnUrl' => 'https://shop.example/back', 'description' => 'Order', 'customer' => ['firstName' => 'Noura', 'lastName' => 'S', 'email' => 'noura@example.com', 'phone' => '+966500000001', 'registeredAt' => '2025-01-01', 'paidOrders' => 2], 'billing' => ['line1' => 'King Fahd Road', 'city' => 'Riyadh', 'country' => 'SA'], 'shipping' => ['line1' => 'King Fahd Road', 'city' => 'Riyadh', 'postalCode' => '12271', 'country' => 'SA'], 'items' => [['name' => 'Dates', 'quantity' => 1, 'unitAmount' => 15000, 'category' => 'Food']]];
$shop->put('10', 15000, 'SAR', $details + ['provider' => 'tabby']);
$page = $till->pay('10')['next']['url'];
same('open', $till->settle('10'), 'not paid yet');
same($page, $till->pay('10')['next']['url'], 'the page that is open is used again');
test('customer', ['url' => $page]);
test('fault', ['route' => 'capture', 'mode' => 'answer-lost']);
same('checking', $till->settle('10'), 'the answer to the capture is lost');
same('paid', $till->settle('10'), 'and found by asking');
same(1, $shop->read('10')['paid'], 'once');

// Two pages, both paid.
$shop->put('11', 11000, 'SAR', $details + ['provider' => 'moyasar']);
$first = $till->pay('11')['next']['url'];
$clock += 3600;
$second = $till->pay('11')['next']['url'];
same(false, $first === $second, 'an hour later there is a new page');
test('customer', ['url' => $second]);
$till->settle('11');
test('customer', ['url' => $first]);
$till->settle('11');
same([['again', 'paid'], 1], [array_column($till->ledger('11')['attempts'], 'status'), $shop->read('11')['paid']], 'one counts, the other is to be returned');
same(true, str_contains($shop->read('11')['notes'][0], 'second time'), 'and the shop is told');
$clock = time();

// Refunds.
$shop->put('12', 12000, 'SAR', $details + ['provider' => 'moyasar']);
same('failed', $till->refund('12', 1000)['state'], 'nothing was paid');
test('customer', ['url' => $till->pay('12')['next']['url']]);
$till->settle('12');
same('succeeded', $till->refund('12', 2000, 'damaged')['state'], 'a part');
test('fault', ['route' => 'refund', 'mode' => 'answer-lost']);
$lost = $till->refund('12', 3000);
same(['unresolved', 'T-12-refund-2'], [$lost['state'], $lost['refund']['key']], 'no answer');
same('unresolved', $till->refund('12', 4000)['state'], 'nothing else is returned meanwhile');
same('succeeded', $till->refund('12', 3000)['state'], 'the same one again');
same([2000, 3000], array_column($till->ledger('12')['refunds'], 'amount'), 'two refunds');
same(5000, (new Client())->getPayment(['paymentId' => $till->ledger('12')['attempts'][0]['id']])['amountRefunded'], 'and the provider returned two');
same('failed', $till->refund('12', 7001)['state'], 'more than is left');
test('fault', ['route' => 'refund', 'mode' => 'ambiguous', 'provider' => 'moyasar']);
same('unresolved', $till->refund('12', 1000)['state'], 'the provider did not confirm');
test('reset');
same(['unresolved', 0], [$till->refund('12', 1000)['state'], test('calls')['changes']], 'nothing is sent again');
// The refund had arrived after all. Counting shows it.
(new Client())->refundPayment(['paymentId' => $till->ledger('12')['attempts'][0]['id'], 'amount' => 1000, 'idempotencyKey' => 'the-provider-did-it']);
$till->settle('12');
same([['succeeded', 'succeeded', 'succeeded'], ['succeeded']], [array_column($till->ledger('12')['refunds'], 'status'), $shop->read('12')['refunded']], 'confirmed by counting');
$told = $till->refund('12', 1000);
same(['already', 3], [$told['state'], count($till->ledger('12')['refunds'])], 'who asks again is told, and no money goes back twice');
// Somebody refunds in the dashboard.
(new Client())->refundPayment(['paymentId' => $till->ledger('12')['attempts'][0]['id'], 'amount' => 500, 'idempotencyKey' => 'dashboard']);
$outside = json_encode(['id' => 'evt-12', 'type' => 'payment.refunded', 'provider' => 'moyasar', 'payment' => ['id' => $till->ledger('12')['attempts'][0]['id'], 'reference' => 'T-12', 'status' => 'partially_refunded']]);
$till->webhook($outside, $sign($outside), $secret);
same(true, str_contains(implode($shop->read('12')['notes']), '65.00 SAR'), 'the shop is told');
// A refund that the provider takes its time over.
$shop->put('13', 13000);
$till->pay('13');
$till->settle('13');
test('fault', ['route' => 'refund', 'mode' => 'change', 'with' => ['status' => 'pending']]);
$slow = $till->refund('13', 13000);
same('pending', $slow['state'], 'accepted');
same('failed', $till->refund('13', 1)['state'], 'it counts already');
$no = json_encode(['id' => 'evt-13', 'type' => 'refund.failed', 'provider' => 'mock', 'refund' => ['id' => $slow['refund']['id'], 'paymentId' => $slow['refund']['payment'], 'status' => 'failed', 'amount' => 13000]]);
same([200, 'handled'], $till->webhook($no, $sign($no), $secret), 'refused after days');
same(['failed'], $shop->read('13')['refunded'], 'the shop hears of it');

// A server dies in the middle. Whichever half was written, the next look completes it, once.
$shop->put('15', 15000);
$till->pay('15');
$open = $shop->read('15')['ledger'];
$till->settle('15');
$whole = $shop->read('15');
$shop->write('15', ['paid' => 0, 'state' => 'open', 'by' => null] + $whole);
same(['paid', 1], [$till->settle('15'), $shop->read('15')['paid']], 'the ledger knew it, the order did not');
$shop->write('15', ['ledger' => $open] + $whole);
same(['paid', 1, []], [$till->settle('15'), $shop->read('15')['paid'], $shop->read('15')['notes']], 'the order knew it, the ledger did not');
same('paid', $till->ledger('15')['attempts'][0]['status'], 'and it is not taken for a second payment');

// Ten customers, or one with a nervous finger: one attempt.
$shop->put('14', 14000, 'SAR', $details + ['provider' => 'moyasar']);
test('reset');
$children = [];
for ($i = 0; $i < 10; $i += 1) {
    if (($child = pcntl_fork()) === 0) {
        exit($till->pay('14')['state'] === 'open' ? 0 : 1);
    }
    $children[] = $child;
}
$codes = [];
foreach ($children as $child) {
    pcntl_waitpid($child, $code);
    $codes[] = pcntl_wexitstatus($code);
}
same([array_fill(0, 10, 0), 1], [$codes, count($till->ledger('14')['attempts'])], 'all ten are led to the same page');
same(1, count(array_filter(test('calls')['calls'], static fn (array $call): bool => $call['route'] === 'create')), 'and the gateway was asked once');

// The step in between, for providers that take a form post or show a card form in the page.
$form = Page::render(['type' => 'form', 'url' => 'https://pay.example/"x', 'fields' => ['a' => '<b>']], 'https://shop.example/back', 'ar');
same([true, true, true], [str_contains($form, 'value="&lt;b&gt;"'), str_contains($form, 'pay.example/&quot;x'), str_contains($form, 'dir="rtl"')], 'nothing gets out of its attribute');
same(true, str_contains(Page::render(['type' => 'widget', 'scriptUrl' => 'https://pay.example/w.js', 'integrity' => 'sha384-x', 'brands' => 'MADA VISA'], 'https://shop.example/back'), 'data-brands="MADA VISA"'), 'the card form');

array_map('unlink', glob("$directory/*"));
rmdir($directory);
echo "ok: $checks checks of the money rules\n";
