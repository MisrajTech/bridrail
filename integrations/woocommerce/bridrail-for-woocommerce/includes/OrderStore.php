<?php
/**
 * A WooCommerce order, as the money rules want to see it.
 *
 * @package Bridrail\WooCommerce
 */

declare(strict_types=1);

namespace Bridrail\WooCommerce;

use Bridrail\Shop\Busy;
use Bridrail\Shop\Money;
use Bridrail\Shop\Order;
use Bridrail\Shop\Store;

defined( 'ABSPATH' ) || exit;

final class OrderStore implements Store {
	public function __construct( private readonly string $prefix, private readonly string $provider = '' ) {
	}

	public function locked( string $id, callable $work ): mixed {
		global $wpdb;
		// The database frees the lock by itself when this process dies.
		$name = 'bridrail:' . md5( DB_NAME . $wpdb->prefix . $id );
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, 8)', $name ) ) ) {
			throw new Busy( "Order $id is being worked on" );
		}
		try {
			return $work();
		} finally {
			$wpdb->query( $wpdb->prepare( 'DO RELEASE_LOCK(%s)', $name ) );
		}
	}

	public function order( string $id ): ?Order {
		$order = self::fresh( (int) $id );
		if ( ! $order ) {
			return null;
		}
		return new Order(
			$id,
			$this->prefix . $id,
			Money::toMinor( $order->get_total( 'edit' ), $order->get_currency() ),
			$order->get_currency(),
			null !== $order->get_date_paid( 'edit' ),
			$this->details( $order ),
			$order->get_transaction_id( 'edit' ) ?: null
		);
	}

	public function idOf( string $reference ): ?string {
		$id = str_starts_with( $reference, $this->prefix ) ? substr( $reference, strlen( $this->prefix ) ) : '';
		return ctype_digit( $id ) && wc_get_order( (int) $id ) instanceof \WC_Order ? $id : null;
	}

	public function idOfPayment( string $paymentId ): ?string {
		return Ledger::order_of( $paymentId );
	}

	public function load( string $id ): array {
		return Ledger::read( (int) $id );
	}

	public function save( string $id, array $ledger ): void {
		Ledger::write( (int) $id, $ledger );
	}

	public function paid( string $id, array $payment, array $ledger ): void {
		// If this server stops between the two, Till finds the difference at the next look and finishes the job.
		$this->save( $id, $ledger );
		$order = self::fresh( (int) $id );
		// Sets the date paid, the transaction and "processing" in one save. It answers false instead of throwing.
		if ( ! $order || ! $order->payment_complete( $payment['transactionId'] ?? $payment['id'] ) || ! self::fresh( (int) $id )?->get_date_paid( 'edit' ) ) {
			throw new \RuntimeException( "Order $id could not be marked as paid" );
		}
	}

	public function state( string $id, string $state ): void {
		$order  = self::fresh( (int) $id );
		$status = array( 'open' => 'pending', 'waiting' => 'on-hold', 'unresolved' => 'on-hold', 'failed' => 'failed' )[ $state ];
		// A shop that has already cancelled or shipped an order has decided for itself.
		if ( $order && ! $order->has_status( $status ) && $order->has_status( array( 'pending', 'failed', 'on-hold', 'checkout-draft' ) ) ) {
			$order->update_status( $status, 'waiting' === $state ? __( 'The payment is being processed.', 'bridrail-for-woocommerce' ) : '' );
		}
	}

	public function note( string $id, string $text, bool $urgent = false ): void {
		self::fresh( (int) $id )?->add_order_note( "Bridrail: $text" );
		wc_get_logger()->log( $urgent ? 'critical' : 'notice', "Order $id: $text", array( 'source' => 'bridrail' ) );
		if ( $urgent ) {
			/**
			 * Somebody has to look at an order. Send it wherever your team reads.
			 *
			 * @param int    $order_id The order.
			 * @param string $text     What happened.
			 */
			do_action( 'bridrail_attention', (int) $id, $text );
			/* translators: %s: order number */
			wp_mail( get_option( 'admin_email' ), sprintf( __( 'Order %s needs a look', 'bridrail-for-woocommerce' ), $id ), $text );
		}
	}

	public function refunded( string $id, array $refund ): void {
		$amount = Money::toDecimal( $refund['amount'], $refund['currency'] );
		if ( 'failed' === $refund['status'] ) {
			$this->note( $id, "Refund {$refund['key']} of $amount {$refund['currency']} was refused by the provider after it had been accepted. The customer has not received it. Remove the refund from the order, or return the money another way.", true );
			return;
		}
		// WooCommerce took its record away when nobody could confirm the refund. It is confirmed now, so the record returns.
		if ( in_array( $refund['was'], array( 'lost', 'asking' ), true ) ) {
			$made = wc_create_refund( array( 'order_id' => (int) $id, 'amount' => $amount, 'reason' => $refund['reason'] ?? '', 'refund_payment' => false ) );
			$this->note( $id, is_wp_error( $made ) ? "Refund {$refund['key']} of $amount {$refund['currency']} went through, but could not be recorded: {$made->get_error_message()}" : "Refund {$refund['key']} of $amount {$refund['currency']} is confirmed.", is_wp_error( $made ) );
		} elseif ( 'succeeded' === $refund['status'] ) {
			$this->note( $id, "Refund {$refund['key']} of $amount {$refund['currency']} has reached the customer." );
		}
	}

	/** The order as the database has it now, whatever this request or an object cache remembers. */
	private static function fresh( int $id ): ?\WC_Order {
		clean_post_cache( $id );
		$cache = \Automattic\WooCommerce\Caches\OrderCache::class;
		if ( class_exists( $cache ) ) {
			wc_get_container()->get( $cache )->remove( $id );
		}
		$store = \WC_Data_Store::load( 'order' );
		if ( $store->has_callable( 'clear_cached_data' ) ) {
			$store->clear_cached_data( array( $id ) );
		}
		$order = wc_get_order( $id );
		return $order instanceof \WC_Order ? $order : null;
	}

	/** @return array<string, mixed> */
	private function details( \WC_Order $order ): array {
		$currency = $order->get_currency();
		$minor    = static fn ( $amount ): int => Money::toMinor( number_format( (float) $amount, Money::digits( $currency ), '.', '' ), $currency );
		$full     = static fn ( array $values ): array => array_filter( $values, static fn ( $value ): bool => '' !== $value && null !== $value && array() !== $value );
		$user     = $order->get_user();
		$back     = Plugin::address( 'bridrail_return', $order );
		$items    = array();
		foreach ( $order->get_items() as $item ) {
			$product = $item->get_product();
			$terms   = $product ? get_the_terms( $product->get_parent_id() ?: $product->get_id(), 'product_cat' ) : false;
			$items[] = $full(
				array(
					'name'       => mb_substr( $item->get_name() ?: '-', 0, 200 ),
					'quantity'   => max( 1, (int) $item->get_quantity() ),
					'unitAmount' => $minor( $order->get_item_total( $item, true, false ) ),
					'reference'  => $product ? (string) ( $product->get_sku() ?: $product->get_id() ) : '',
					'category'   => is_array( $terms ) ? $terms[0]->name : __( 'Other', 'bridrail-for-woocommerce' ),
					'url'        => $product ? $product->get_permalink() : '',
					'imageUrl'   => $product && $product->get_image_id() ? (string) wp_get_attachment_url( (int) $product->get_image_id() ) : '',
				)
			);
		}
		$place = static fn ( string $kind ): array => $full(
			array(
				'line1'      => trim( $order->{"get_{$kind}_address_1"}() . ' ' . $order->{"get_{$kind}_address_2"}() ),
				'city'       => $order->{"get_{$kind}_city"}(),
				'state'      => $order->{"get_{$kind}_state"}(),
				'postalCode' => $order->{"get_{$kind}_postcode"}(),
				'country'    => $order->{"get_{$kind}_country"}(),
			)
		);
		return $full(
			array(
				'provider'       => $this->provider,
				/* translators: 1: order number, 2: shop name */
				'description'    => mb_substr( sprintf( __( 'Order %1$s at %2$s', 'bridrail-for-woocommerce' ), $order->get_order_number(), wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ) ), 0, 500 ),
				'locale'         => array( 'ar' => 'ar', 'tr' => 'tr' )[ substr( determine_locale(), 0, 2 ) ] ?? 'en',
				'returnUrl'      => $back,
				'cancelUrl'      => $back,
				'customer'       => $full(
					array(
						'firstName'    => $order->get_billing_first_name(),
						'lastName'     => $order->get_billing_last_name(),
						'email'        => $order->get_billing_email(),
						'phone'        => self::phone( $order->get_billing_phone(), $order->get_billing_country() ),
						'registeredAt' => gmdate( 'Y-m-d', $user ? (int) strtotime( $user->user_registered ) : (int) $order->get_date_created()?->getTimestamp() ),
						'paidOrders'   => $user ? count( wc_get_orders( array( 'customer_id' => $user->ID, 'status' => wc_get_is_paid_statuses(), 'limit' => 100, 'return' => 'ids' ) ) ) : 0,
					)
				),
				'billing'        => $place( 'billing' ),
				'shipping'       => $place( 'shipping' ),
				'items'          => $items,
				'taxAmount'      => $minor( $order->get_total_tax() ),
				'shippingAmount' => $minor( (float) $order->get_shipping_total() + (float) $order->get_shipping_tax() ),
			)
		);
	}

	/** Customers type 0501234567. Providers want +966501234567. */
	private static function phone( string $typed, string $country ): string {
		$digits = preg_replace( '/[^0-9+]/', '', strtr( $typed, array_combine( mb_str_split( '٠١٢٣٤٥٦٧٨٩' ), range( 0, 9 ) ) ) );
		if ( '' === $digits || str_starts_with( $digits, '+' ) ) {
			return $digits;
		}
		$code = WC()->countries->get_country_calling_code( $country );
		$code = is_array( $code ) ? (string) reset( $code ) : (string) $code;
		return match ( true ) {
			str_starts_with( $digits, '00' ) => '+' . substr( $digits, 2 ),
			'' !== $code && str_starts_with( $digits, ltrim( $code, '+' ) ) && strlen( $digits ) > 10 => '+' . $digits,
			default => $code . ltrim( $digits, '0' ),
		};
	}
}
