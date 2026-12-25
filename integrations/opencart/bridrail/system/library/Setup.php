<?php
/**
 * @license GPL-3.0-or-later
 */

declare(strict_types=1);

namespace Bridrail\OpenCart;

use Bridrail\Client;
use Bridrail\Shop\Till;

/** The settings, from config.php where they are defined there, so that secrets need not be in the database. */
final class Setup {
	private const CONSTANTS = ['url' => 'BRIDRAIL_URL', 'key' => 'BRIDRAIL_KEY', 'secret' => 'BRIDRAIL_WEBHOOK_SECRET'];

	/** @param object $registry The registry of the catalog. In the admin, that is a store instance. */
	public function __construct(private readonly object $registry) {
	}

	public function get(string $name): string {
		$constant = self::CONSTANTS[$name] ?? null;

		return $constant !== null && defined($constant) ? (string)constant($constant) : trim((string)$this->registry->get('config')->get('payment_bridrail_' . $name));
	}

	public function ready(): bool {
		return $this->get('url') !== '' && $this->get('key') !== '' && strlen($this->get('secret')) >= 16 && $this->get('prefix') !== '';
	}

	public function till(): Till {
		return new Till(new Client($this->get('url'), $this->get('key'), 25), new OrderStore($this->registry, $this));
	}

	/** Only the customer who was sent to pay for this order knows it. */
	public function token(int $order_id): string {
		return hash_hmac('sha256', "order:$order_id", $this->get('secret'));
	}

	/** For the timer of the server, which has no session. */
	public function timerToken(): string {
		return hash_hmac('sha256', 'timer', $this->get('secret'));
	}
}
