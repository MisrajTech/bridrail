<?php
/**
 * Plugin Name: Bridrail for WooCommerce
 * Description: Mada, KNET, cards, Tabby, Tamara and other ways to pay in the Middle East, through your own Bridrail gateway and your own provider accounts. Experimental.
 * Version: 0.2.0
 * Requires at least: 6.5
 * Requires PHP: 8.2
 * Requires Plugins: woocommerce
 * WC requires at least: 9.0
 * WC tested up to: 11.4
 * Author: BrdgPay
 * License: GPL-3.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-3.0.html
 * Text Domain: bridrail-for-woocommerce
 * Domain Path: /languages
 *
 * @package Bridrail\WooCommerce
 */

declare(strict_types=1);

namespace Bridrail\WooCommerce;

defined( 'ABSPATH' ) || exit;

const FILE = __FILE__;

spl_autoload_register(
	static function ( string $name ): void {
		$places = array(
			'Bridrail\\WooCommerce\\' => __DIR__ . '/includes/',
			'Bridrail\\Shop\\'        => __DIR__ . '/lib/shop/',
			'Bridrail\\'              => __DIR__ . '/lib/client/',
		);
		foreach ( $places as $start => $directory ) {
			if ( str_starts_with( $name, $start ) ) {
				$file = $directory . strtr( substr( $name, strlen( $start ) ), '\\', '/' ) . '.php';
				if ( is_file( $file ) ) {
					require $file;
				}
				return;
			}
		}
	}
);

register_activation_hook( __FILE__, array( Ledger::class, 'install' ) );
register_deactivation_hook( __FILE__, array( Plugin::class, 'stop' ) );

add_action(
	'before_woocommerce_init',
	static function (): void {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', FILE, true );
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'cart_checkout_blocks', FILE, true );
		}
	}
);

add_action(
	'plugins_loaded',
	static function (): void {
		if ( class_exists( 'WC_Payment_Gateway' ) ) {
			Plugin::start();
		}
	}
);
