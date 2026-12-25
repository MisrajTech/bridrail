<?php
/**
 * Two small tables: what is known about the payments of each order, and which order a payment belongs to.
 *
 * They are the same with and without High-Performance Order Storage, and are never read from a cache.
 *
 * @package Bridrail\WooCommerce
 */

declare(strict_types=1);

namespace Bridrail\WooCommerce;

defined( 'ABSPATH' ) || exit;

final class Ledger {
	/** What the timer still has to ask about. */
	private const OPEN = array( 'open', 'asking', 'processing', 'lost', 'pending' );

	public static function install(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$collate = $wpdb->get_charset_collate();
		dbDelta(
			"CREATE TABLE {$wpdb->prefix}bridrail_ledger (
				order_id bigint(20) unsigned NOT NULL,
				data longtext NOT NULL,
				is_open tinyint(1) NOT NULL DEFAULT 0,
				updated_at int(10) unsigned NOT NULL,
				PRIMARY KEY  (order_id),
				KEY is_open (is_open, updated_at)
			) $collate;"
		);
		dbDelta(
			"CREATE TABLE {$wpdb->prefix}bridrail_payment (
				payment_id varchar(191) NOT NULL,
				order_id bigint(20) unsigned NOT NULL,
				PRIMARY KEY  (payment_id)
			) $collate;"
		);
	}

	/** @return array<string, mixed> */
	public static function read( int $order_id ): array {
		global $wpdb;
		$data = $wpdb->get_var( $wpdb->prepare( "SELECT data FROM {$wpdb->prefix}bridrail_ledger WHERE order_id = %d", $order_id ) );
		self::check( 'read' );
		return null === $data ? array() : json_decode( $data, true, 512, JSON_THROW_ON_ERROR );
	}

	/** @param array<string, mixed> $ledger */
	public static function write( int $order_id, array $ledger ): void {
		global $wpdb;
		$states = array_merge( array_column( $ledger['attempts'], 'status' ), array_column( $ledger['refunds'], 'status' ) );
		$open   = array_intersect( $states, self::OPEN ) !== array();
		$wpdb->query( $wpdb->prepare( "REPLACE INTO {$wpdb->prefix}bridrail_ledger (order_id, data, is_open, updated_at) VALUES (%d, %s, %d, %d)", $order_id, json_encode( $ledger, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE ), $open, time() ) );
		self::check( 'write' );
		foreach ( $ledger['attempts'] as $attempt ) {
			foreach ( array_filter( array( $attempt['id'] ?? null, $attempt['transaction'] ?? null ) ) as $payment ) {
				$wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO {$wpdb->prefix}bridrail_payment (payment_id, order_id) VALUES (%s, %d)", substr( $payment, 0, 191 ), $order_id ) );
			}
		}
	}

	public static function order_of( string $payment ): ?string {
		global $wpdb;
		return $wpdb->get_var( $wpdb->prepare( "SELECT order_id FROM {$wpdb->prefix}bridrail_payment WHERE payment_id = %s", substr( $payment, 0, 191 ) ) );
	}

	/** @return list<int> Orders that still have a question open, the longest untouched first. */
	public static function open( int $limit = 25 ): array {
		global $wpdb;
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT order_id FROM {$wpdb->prefix}bridrail_ledger WHERE is_open = 1 AND updated_at > %d ORDER BY updated_at LIMIT %d", time() - 7 * DAY_IN_SECONDS, $limit ) ) );
	}

	/** So that one order nobody can settle does not keep the others waiting. */
	public static function touch( int $order_id ): void {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->prefix}bridrail_ledger SET updated_at = updated_at + 1 WHERE order_id = %d", $order_id ) );
	}

	/** A ledger that could not be written must stop everything: the next step may be a payment. */
	private static function check( string $what ): void {
		global $wpdb;
		if ( '' !== $wpdb->last_error ) {
			throw new \RuntimeException( "Bridrail could not $what its ledger: {$wpdb->last_error}" );
		}
	}
}
