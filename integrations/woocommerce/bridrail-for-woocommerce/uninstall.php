<?php
/**
 * Takes the settings away, and with them the key. The ledger stays: it says which payments and refunds belong to your orders.
 * Drop the tables {prefix}bridrail_ledger and {prefix}bridrail_payment yourself once you no longer need that.
 *
 * @package Bridrail\WooCommerce
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'woocommerce_bridrail_settings' );
