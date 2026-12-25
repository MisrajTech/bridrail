<?php
/**
 * The same way to pay in the block checkout.
 *
 * @package Bridrail\WooCommerce
 */

declare(strict_types=1);

namespace Bridrail\WooCommerce;

use Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType;

defined( 'ABSPATH' ) || exit;

final class Blocks extends AbstractPaymentMethodType {
	protected $name = Gateway::ID;

	public function initialize(): void {
		$this->settings = get_option( 'woocommerce_bridrail_settings', array() );
	}

	public function is_active(): bool {
		return (bool) ( WC()->payment_gateways()->payment_gateways()[ Gateway::ID ] ?? null )?->is_available();
	}

	public function get_payment_method_script_handles(): array {
		wp_register_script( 'bridrail-blocks', plugins_url( 'assets/blocks.js', FILE ), array( 'wc-blocks-registry', 'wc-settings', 'wp-element', 'wp-html-entities' ), '0.2.0', true );
		return array( 'bridrail-blocks' );
	}

	public function get_payment_method_data(): array {
		$gateway = WC()->payment_gateways()->payment_gateways()[ Gateway::ID ];
		// Read by every visitor. The address, key and secret stay on the server.
		return array( 'title' => $gateway->get_title(), 'description' => $gateway->get_description(), 'supports' => $gateway->supports );
	}
}
