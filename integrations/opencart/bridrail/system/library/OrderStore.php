<?php
/**
 * @license GPL-3.0-or-later
 */

declare(strict_types=1);

namespace Bridrail\OpenCart;

use Bridrail\Shop\Busy;
use Bridrail\Shop\Money;
use Bridrail\Shop\Order;
use Bridrail\Shop\Store;

/** An OpenCart order, as the money rules want to see it. */
final class OrderStore implements Store {
	private const OPEN = ['open', 'asking', 'processing', 'lost', 'pending'];
	/** Calling codes of the region, for customers who type 0501234567. */
	private const CODES = ['SA' => '966', 'AE' => '971', 'KW' => '965', 'BH' => '973', 'QA' => '974', 'OM' => '968', 'JO' => '962', 'EG' => '20', 'IQ' => '964', 'LB' => '961', 'TR' => '90', 'MA' => '212', 'TN' => '216', 'DZ' => '213', 'LY' => '218', 'YE' => '967', 'PS' => '970', 'SY' => '963', 'SD' => '249'];

	/** An order without an address still has a currency, and that names the country for most of the region. */
	private const HOME = ['SAR' => 'SA', 'AED' => 'AE', 'KWD' => 'KW', 'BHD' => 'BH', 'QAR' => 'QA', 'OMR' => 'OM', 'JOD' => 'JO', 'EGP' => 'EG', 'IQD' => 'IQ', 'TRY' => 'TR'];

	private readonly object $db;
	private readonly string $table;

	public function __construct(private readonly object $registry, private readonly Setup $setup) {
		$this->db = $registry->get('db');
		$this->table = DB_PREFIX . 'bridrail_ledger';
	}

	public static function install(object $db): void {
		$db->query("CREATE TABLE IF NOT EXISTS `" . DB_PREFIX . "bridrail_ledger` (`order_id` INT(11) NOT NULL, `data` MEDIUMTEXT NOT NULL, `is_open` TINYINT(1) NOT NULL DEFAULT '0', `updated_at` INT(10) UNSIGNED NOT NULL, PRIMARY KEY (`order_id`), KEY `is_open` (`is_open`, `updated_at`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
		$db->query("CREATE TABLE IF NOT EXISTS `" . DB_PREFIX . "bridrail_payment` (`payment_id` VARCHAR(191) NOT NULL, `order_id` INT(11) NOT NULL, PRIMARY KEY (`payment_id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
	}

	public function locked(string $id, callable $work): mixed {
		// The database frees the lock by itself when this process dies.
		$name = $this->db->escape('bridrail:' . md5(DB_DATABASE . DB_PREFIX . $id));
		if ((string)$this->db->query("SELECT GET_LOCK('$name', 8) AS `taken`")->row['taken'] !== '1') {
			throw new Busy("Order $id is being worked on");
		}
		try {
			return $work();
		} finally {
			$this->db->query("DO RELEASE_LOCK('$name')");
		}
	}

	public function order(string $id): ?Order {
		$info = $this->model()->getOrder((int)$id);

		if (!$info) {
			return null;
		}
		$config = $this->registry->get('config');
		$ledger = $this->load($id);
		// OpenCart has no field for "paid", and its list of "processing" statuses contains Pending out of the box. So only
		// three things count: our own ledger, the status we set once it is paid, and an order the shop has completed.
		$done = array_map('intval', [(int)$this->setup->get('paid_status_id'), ...(array)$config->get('config_complete_status')]);
		$paid = in_array((int)$info['order_status_id'], $done, true) || in_array('paid', array_column($ledger['attempts'] ?? [], 'status'), true);

		return new Order($id, $this->setup->get('prefix') . $id, $this->minor((float)$info['total'], $info), $info['currency_code'], $paid, $this->details($info));
	}

	public function idOf(string $reference): ?string {
		$prefix = $this->setup->get('prefix');
		$id = str_starts_with($reference, $prefix) ? substr($reference, strlen($prefix)) : '';

		return ctype_digit($id) && $this->db->query("SELECT `order_id` FROM `" . DB_PREFIX . "order` WHERE `order_id` = '" . (int)$id . "'")->num_rows ? $id : null;
	}

	public function idOfPayment(string $paymentId): ?string {
		$query = $this->db->query("SELECT `order_id` FROM `" . DB_PREFIX . "bridrail_payment` WHERE `payment_id` = '" . $this->db->escape(substr($paymentId, 0, 191)) . "'");

		return $query->num_rows ? (string)$query->row['order_id'] : null;
	}

	public function load(string $id): array {
		$query = $this->db->query("SELECT `data` FROM `$this->table` WHERE `order_id` = '" . (int)$id . "'");

		return $query->num_rows ? json_decode($query->row['data'], true, 512, JSON_THROW_ON_ERROR) : [];
	}

	public function save(string $id, array $ledger): void {
		$states = array_merge(array_column($ledger['attempts'], 'status'), array_column($ledger['refunds'], 'status'));
		$this->db->query("REPLACE INTO `$this->table` SET `order_id` = '" . (int)$id . "', `data` = '" . $this->db->escape(json_encode($ledger, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)) . "', `is_open` = '" . (int)(array_intersect($states, self::OPEN) !== []) . "', `updated_at` = '" . time() . "'");
		foreach ($ledger['attempts'] as $attempt) {
			foreach (array_filter([$attempt['id'] ?? null, $attempt['transaction'] ?? null]) as $payment) {
				$this->db->query("INSERT IGNORE INTO `" . DB_PREFIX . "bridrail_payment` SET `payment_id` = '" . $this->db->escape(substr($payment, 0, 191)) . "', `order_id` = '" . (int)$id . "'");
			}
		}
	}

	/** @return list<int> Orders with a question still open, the longest untouched first. */
	public function open(): array {
		return array_map(static fn (array $row): int => (int)$row['order_id'], $this->db->query("SELECT `order_id` FROM `$this->table` WHERE `is_open` = '1' AND `updated_at` > '" . (time() - 7 * 86400) . "' ORDER BY `updated_at` LIMIT 25")->rows);
	}

	/** So that one order nobody can settle does not keep the others waiting. */
	public function touch(int $id): void {
		$this->db->query("UPDATE `$this->table` SET `updated_at` = `updated_at` + 1 WHERE `order_id` = '" . $id . "'");
	}

	public function paid(string $id, array $payment, array $ledger): void {
		// One transaction: the ledger, the status, the stock and the history. All of it, or nothing.
		$this->db->query("START TRANSACTION");
		try {
			$this->save($id, $ledger);
			if (!$this->model()->addHistory((int)$id, (int)$this->setup->get('paid_status_id'), 'Bridrail: ' . ($payment['transactionId'] ?? $payment['id']), true)) {
				throw new \RuntimeException("Order $id could not be marked as paid");
			}
			$this->db->query("COMMIT");
		} catch (\Throwable $error) {
			$this->db->query("ROLLBACK");
			throw $error;
		}
	}

	public function state(string $id, string $state): void {
		$status = (int)$this->registry->get('config')->get('config_order_status_id');
		// An order that never got a status is not in the list yet, and a declined card should not write to the customer.
		if (($state === 'waiting' || $state === 'unresolved') && $this->status($id) === 0) {
			$this->model()->addHistory((int)$id, $status, $state === 'waiting' ? 'Bridrail: the payment is being processed.' : 'Bridrail: the payment is being checked.');
		}
	}

	public function note(string $id, string $text, bool $urgent = false): void {
		// Straight into the history: a remark for the shop is no reason to write to the customer.
		$this->db->query("INSERT INTO `" . DB_PREFIX . "order_history` SET `order_id` = '" . (int)$id . "', `order_status_id` = '" . $this->status($id) . "', `notify` = '0', `comment` = '" . $this->db->escape("Bridrail: $text") . "', `date_added` = NOW()");
		$this->registry->get('log')->write("Bridrail, order $id: $text");
	}

	public function refunded(string $id, array $refund): void {
		$sum = Money::toDecimal($refund['amount'], $refund['currency']) . ' ' . $refund['currency'];
		$this->note($id, $refund['status'] === 'failed'
			? "Refund {$refund['key']} of $sum was refused by the provider after it had been accepted. The customer has not received it. Return the money another way."
			: "Refund {$refund['key']} of $sum is confirmed.", $refund['status'] === 'failed');
		$this->finish($id);
	}

	/** Once everything has gone back, the order says so, and the stock returns. */
	public function finish(string $id): void {
		$ledger = $this->load($id);
		$paid = array_sum(array_map(static fn (array $attempt): int => $attempt['status'] === 'paid' ? $attempt['amount'] : 0, $ledger['attempts'] ?? []));
		$given = array_sum(array_map(static fn (array $refund): int => in_array($refund['status'], ['succeeded', 'pending'], true) ? $refund['amount'] : 0, $ledger['refunds'] ?? []));
		$status = (int)$this->setup->get('refunded_status_id');
		if ($paid > 0 && $given >= $paid && $status > 0 && $this->status($id) !== $status) {
			$this->model()->addHistory((int)$id, $status, 'Bridrail: everything was refunded.');
		}
	}

	private function status(string $id): int {
		return (int)($this->db->query("SELECT `order_status_id` FROM `" . DB_PREFIX . "order` WHERE `order_id` = '" . (int)$id . "'")->row['order_status_id'] ?? 0);
	}

	/** @return object catalog/model/checkout/order */
	private function model(): object {
		$this->registry->get('load')->model('checkout/order');

		return $this->registry->get('model_checkout_order');
	}

	/**
	 * What the customer was shown: the shop's base price in the currency of the order, rounded as OpenCart rounds it.
	 *
	 * @param array<string, mixed> $info
	 */
	private function minor(float $base, array $info): int {
		return Money::toMinor((float)$this->registry->get('currency')->format($base, $info['currency_code'], (float)$info['currency_value'], false), $info['currency_code']);
	}

	/**
	 * @param array<string, mixed> $info
	 * @return array<string, mixed>
	 */
	private function details(array $info): array {
		$full = static fn (array $values): array => array_filter($values, static fn ($value): bool => $value !== '' && $value !== null && $value !== []);
		// OpenCart keeps text the way it goes into a page.
		$text = static fn ($value): string => trim(html_entity_decode((string)$value, ENT_QUOTES, 'UTF-8'));
		$link = fn (string $what): string => rtrim($info['store_url'], '/') . '/index.php?route=extension/bridrail/payment/bridrail.' . $what . '&order_id=' . (int)$info['order_id'] . '&token=' . $this->setup->token((int)$info['order_id']) . '&language=' . rawurlencode($info['language_code']);
		$sum = fn (string $code): int => $this->minor(max(0, array_sum(array_map(static fn (array $total): float => $total['code'] === $code ? (float)$total['value'] : 0, $info['totals']))), $info);
		$place = static fn (string $kind): array => $full([
			'line1' => trim($text($info["{$kind}_address_1"]) . ' ' . $text($info["{$kind}_address_2"])), 'city' => $text($info["{$kind}_city"]), 'state' => $text($info["{$kind}_zone"]),
			'postalCode' => $text($info["{$kind}_postcode"]), 'country' => $info["{$kind}_iso_code_2"]
		]);
		$customer = (int)$info['customer_id'];
		$since = $customer ? $this->db->query("SELECT `date_added` FROM `" . DB_PREFIX . "customer` WHERE `customer_id` = '" . $customer . "'")->row['date_added'] ?? $info['date_added'] : $info['date_added'];
		$done = implode(',', array_map('intval', (array)$this->registry->get('config')->get('config_complete_status'))) ?: '0';

		return $full([
			'provider' => $this->setup->get('provider'),
			'description' => mb_substr('#' . $info['order_id'] . ' ' . $text($info['store_name']), 0, 500),
			'locale' => ['ar' => 'ar', 'tr' => 'tr'][substr($info['language_code'], 0, 2)] ?? 'en',
			'returnUrl' => $link('back'),
			'cancelUrl' => $link('back'),
			'customer' => $full([
				'firstName' => $text($info['firstname']), 'lastName' => $text($info['lastname']), 'email' => $info['email'],
				'phone' => self::phone((string)$info['telephone'], $info['payment_iso_code_2'] ?: ($info['shipping_iso_code_2'] ?: (self::HOME[$info['currency_code']] ?? ''))),
				'registeredAt' => substr((string)$since, 0, 10),
				'paidOrders' => $customer ? (int)$this->db->query("SELECT COUNT(*) AS `total` FROM `" . DB_PREFIX . "order` WHERE `customer_id` = '" . $customer . "' AND `order_status_id` IN ($done)")->row['total'] : 0
			]),
			'billing' => $place('payment'),
			'shipping' => $place('shipping'),
			'items' => array_map(fn (array $product): array => $full([
				'name' => mb_substr($text($product['name']) ?: '-', 0, 200), 'quantity' => max(1, (int)$product['quantity']), 'unitAmount' => $this->minor((float)$product['price'] + (float)$product['tax'], $info),
				'reference' => (string)($product['model'] ?: $product['product_id']), 'category' => $this->category((int)$product['product_id'], (int)$info['language_id'])
			]), $info['products']),
			'taxAmount' => $sum('tax'),
			'shippingAmount' => $sum('shipping')
		]);
	}

	private function category(int $product, int $language): string {
		$query = $this->db->query("SELECT `cd`.`name` FROM `" . DB_PREFIX . "product_to_category` `pc` JOIN `" . DB_PREFIX . "category_description` `cd` ON (`cd`.`category_id` = `pc`.`category_id`) WHERE `pc`.`product_id` = '" . $product . "' AND `cd`.`language_id` = '" . $language . "' LIMIT 1");

		return $query->num_rows ? html_entity_decode($query->row['name'], ENT_QUOTES, 'UTF-8') : 'Other';
	}

	/** Customers type 0501234567. Providers want +966501234567. */
	private static function phone(string $typed, string $country): string {
		$digits = preg_replace('/[^0-9+]/', '', strtr($typed, array_combine(mb_str_split('٠١٢٣٤٥٦٧٨٩'), range(0, 9))));
		$code = self::CODES[$country] ?? '';

		return match (true) {
			$digits === '' || str_starts_with($digits, '+') || $code === '' => $digits,
			str_starts_with($digits, '00') => '+' . substr($digits, 2),
			str_starts_with($digits, $code) && strlen($digits) > 10 => '+' . $digits,
			default => "+$code" . ltrim($digits, '0'),
		};
	}
}
