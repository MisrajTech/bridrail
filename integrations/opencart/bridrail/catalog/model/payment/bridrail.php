<?php
namespace Opencart\Catalog\Model\Extension\Bridrail\Payment;

require_once DIR_EXTENSION . 'bridrail/system/library/boot.php';

/**
 * Whether this way to pay is offered.
 *
 * @license GPL-3.0-or-later
 */
class Bridrail extends \Opencart\System\Engine\Model {
	/**
	 * @param array<string, mixed> $address
	 *
	 * @return array<string, mixed>
	 */
	public function getMethods(array $address = []): array {
		$this->load->language('extension/bridrail/payment/bridrail');

		$zone = (int)$this->config->get('payment_bridrail_geo_zone_id');
		$offered = (new \Bridrail\OpenCart\Setup($this->registry))->ready() && !$this->cart->hasSubscription() && \Bridrail\Shop\Money::knows($this->session->data['currency'] ?? $this->config->get('config_currency'));

		if ($offered && $zone && $this->config->get('config_checkout_payment_address')) {
			$this->load->model('localisation/geo_zone');
			$offered = (bool)$this->model_localisation_geo_zone->getGeoZone($zone, (int)($address['country_id'] ?? 0), (int)($address['zone_id'] ?? 0));
		}

		if (!$offered) {
			return [];
		}

		return [
			'code' => 'bridrail',
			'name' => $this->language->get('heading_title'),
			'option' => ['bridrail' => ['code' => 'bridrail.bridrail', 'name' => $this->language->get('heading_title')]],
			'sort_order' => $this->config->get('payment_bridrail_sort_order')
		];
	}
}
