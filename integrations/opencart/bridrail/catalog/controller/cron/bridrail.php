<?php
namespace Opencart\Catalog\Controller\Extension\Bridrail\Cron;

require_once DIR_EXTENSION . 'bridrail/system/library/boot.php';

use Bridrail\OpenCart\OrderStore;
use Bridrail\OpenCart\Setup;

/**
 * For the customer who never comes back, when no webhook does either.
 *
 * @license GPL-3.0-or-later
 */
class Bridrail extends \Opencart\System\Engine\Controller {
	public function index(int $cron_id = 0, string $code = '', string $cycle = '', string $date_added = '', string $date_modified = ''): void {
		$this->run();
	}

	public function run(): int {
		$setup = new Setup($this->registry);
		if (!$setup->ready()) {
			return 0;
		}
		$store = new OrderStore($this->registry, $setup);
		$till = $setup->till();
		$count = 0;
		foreach ($store->open() as $order_id) {
			try {
				$till->settle((string)$order_id);
				$count++;
			} catch (\Throwable $error) {
				$this->log->write("Bridrail, order $order_id: {$error->getMessage()}");
			}
			$store->touch($order_id);
		}

		return $count;
	}
}
