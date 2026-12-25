<?php
/**
 * Connects everything to WordPress: the way to pay, three addresses, a timer and two buttons.
 *
 * @package Bridrail\WooCommerce
 */

declare(strict_types=1);

namespace Bridrail\WooCommerce;

use Bridrail\Client;
use Bridrail\Shop\Busy;
use Bridrail\Shop\Page;
use Bridrail\Shop\Till;

defined( 'ABSPATH' ) || exit;

final class Plugin {
	private const TIMER = 'bridrail_settle_open_orders';

	public static function start(): void {
		add_filter( 'woocommerce_payment_gateways', static fn ( array $gateways ): array => array( ...$gateways, Gateway::class ) );
		add_action( 'woocommerce_blocks_payment_method_type_registration', static function ( $registry ): void { $registry->register( new Blocks() ); } );
		add_action( 'woocommerce_api_bridrail_webhook', array( self::class, 'webhook' ) );
		add_action( 'woocommerce_api_bridrail_return', array( self::class, 'back' ) );
		add_action( 'woocommerce_api_bridrail_page', array( self::class, 'page' ) );
		add_action( self::TIMER, array( self::class, 'settle' ) );
		add_action( 'action_scheduler_init', array( self::class, 'schedule' ) );
		add_filter( 'woocommerce_cancel_unpaid_order', array( self::class, 'may_cancel' ), 10, 2 );
		add_filter( 'woocommerce_order_actions', array( self::class, 'actions' ), 10, 2 );
		add_action( 'woocommerce_order_action_bridrail_check', array( self::class, 'check' ) );
		add_action( 'woocommerce_order_action_bridrail_release', array( self::class, 'release' ) );
	}

	/** wp-config.php wins over the settings page, so that secrets need not be in the database. */
	public static function setting( string $name ): string {
		$constant = array( 'url' => 'BRIDRAIL_URL', 'key' => 'BRIDRAIL_KEY', 'secret' => 'BRIDRAIL_WEBHOOK_SECRET' )[ $name ] ?? '';
		$settings = get_option( 'woocommerce_bridrail_settings', array() );
		return '' !== $constant && defined( $constant ) ? (string) constant( $constant ) : trim( (string) ( $settings[ $name ] ?? ( 'prefix' === $name ? 'WC-' : '' ) ) );
	}

	public static function ready(): bool {
		return '' !== self::setting( 'url' ) && '' !== self::setting( 'key' ) && strlen( self::setting( 'secret' ) ) >= 16;
	}

	public static function till(): Till {
		// Less than the 30 seconds that PHP usually has, so that an answer that does not come is still written down.
		return new Till( new Client( self::setting( 'url' ), self::setting( 'key' ), 25 ), new OrderStore( self::setting( 'prefix' ), self::setting( 'provider' ) ) );
	}

	/** One of this plugin's own addresses. With an order, it carries the order's key, which only its customer has. */
	public static function address( string $what, ?\WC_Order $order = null ): string {
		$url = add_query_arg( 'wc-api', $what, home_url( '/' ) );
		return $order ? add_query_arg( array( 'order' => $order->get_id(), 'key' => $order->get_order_key() ), $url ) : $url;
	}

	public static function webhook(): never {
		$body = (string) file_get_contents( 'php://input', false, null, 0, 1_000_000 );
		try {
			[ $status, $word ] = self::till()->webhook( $body, isset( $_SERVER['HTTP_X_BRIDRAIL_SIGNATURE'] ) ? wp_unslash( $_SERVER['HTTP_X_BRIDRAIL_SIGNATURE'] ) : null, self::setting( 'secret' ) );
		} catch ( \Throwable $error ) {
			wc_get_logger()->error( "Webhook: {$error->getMessage()}", array( 'source' => 'bridrail' ) );
			[ $status, $word ] = array( 500, 'failed' );
		}
		nocache_headers();
		wp_send_json( array( 'result' => $word ), $status );
	}

	/** The customer is back. That proves nothing, so ask. */
	public static function back(): never {
		$order = self::asked_order();
		try {
			$state = self::till()->settle( (string) $order->get_id() );
		} catch ( \Throwable ) {
			$state = 'checking';
		}
		$gateway = WC()->payment_gateways()->payment_gateways()[ Gateway::ID ];
		if ( 'paid' === $state || 'checking' === $state ) {
			WC()->cart?->empty_cart();
			wp_safe_redirect( $gateway->get_return_url( $order ) );
			exit;
		}
		wc_add_notice( 'failed' === $state ? __( 'The payment was declined. Nothing was taken. You can try again or choose another way to pay.', 'bridrail-for-woocommerce' ) : __( 'The payment was not finished. You can continue here.', 'bridrail-for-woocommerce' ), 'failed' === $state ? 'error' : 'notice' );
		wp_safe_redirect( $order->get_checkout_payment_url() );
		exit;
	}

	/** For providers that take a form post, or show their card form in the shop. */
	public static function page(): never {
		$order    = self::asked_order();
		$attempts = Ledger::read( $order->get_id() )['attempts'] ?? array();
		$next     = $attempts ? end( $attempts )['next'] ?? null : null;
		if ( ! $next || 'redirect' === $next['type'] ) {
			wp_safe_redirect( self::address( 'bridrail_return', $order ) );
			exit;
		}
		nocache_headers();
		header( 'Content-Type: text/html; charset=utf-8' );
		// Escaped in Page.
		echo Page::render( $next, self::address( 'bridrail_return', $order ), determine_locale() ); // phpcs:ignore WordPress.Security.EscapeOutput
		exit;
	}

	private static function asked_order(): \WC_Order {
		// phpcs:disable WordPress.Security.NonceVerification -- The order's key is what proves it is theirs.
		$order = wc_get_order( absint( $_GET['order'] ?? 0 ) );
		$key   = sanitize_text_field( wp_unslash( $_GET['key'] ?? '' ) );
		// phpcs:enable
		if ( ! $order instanceof \WC_Order || Gateway::ID !== $order->get_payment_method() || ! hash_equals( $order->get_order_key(), $key ) ) {
			wp_die( esc_html__( 'There is no such order.', 'bridrail-for-woocommerce' ), '', array( 'response' => 404 ) );
		}
		return $order;
	}

	public static function schedule(): void {
		if ( ! as_has_scheduled_action( self::TIMER, array(), 'bridrail' ) ) {
			as_schedule_recurring_action( time() + 60, 5 * MINUTE_IN_SECONDS, self::TIMER, array(), 'bridrail', true );
		}
	}

	public static function stop(): void {
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			as_unschedule_all_actions( self::TIMER, array(), 'bridrail' );
		}
	}

	/** For the customer who never comes back, when no webhook does either. */
	public static function settle(): void {
		if ( ! self::ready() ) {
			return;
		}
		$till = self::till();
		foreach ( Ledger::open() as $id ) {
			try {
				$till->settle( (string) $id );
			} catch ( Busy ) {
				continue;
			} catch ( \Throwable $error ) {
				wc_get_logger()->error( "Order $id: {$error->getMessage()}", array( 'source' => 'bridrail' ) );
			}
			Ledger::touch( $id );
		}
	}

	/**
	 * WooCommerce cancels orders that stay unpaid. Not one whose payment nobody knows the end of, and never without asking.
	 *
	 * @param bool      $cancel
	 * @param \WC_Order $order
	 */
	public static function may_cancel( $cancel, $order ): bool {
		if ( ! $cancel || Gateway::ID !== $order->get_payment_method() || ! self::ready() ) {
			return (bool) $cancel;
		}
		try {
			return ! in_array( self::till()->settle( (string) $order->get_id() ), array( 'paid', 'checking' ), true );
		} catch ( \Throwable ) {
			return false;
		}
	}

	/**
	 * @param array<string, string> $actions
	 * @param \WC_Order|null        $order
	 * @return array<string, string>
	 */
	public static function actions( $actions, $order = null ): array {
		if ( $order instanceof \WC_Order && Gateway::ID === $order->get_payment_method() ) {
			$actions['bridrail_check']   = __( 'Bridrail: ask the provider now', 'bridrail-for-woocommerce' );
			$ledger                      = Ledger::read( $order->get_id() );
			if ( in_array( 'lost', array_merge( array_column( $ledger['attempts'] ?? array(), 'status' ), array_column( $ledger['refunds'] ?? array(), 'status' ) ), true ) ) {
				$actions['bridrail_release'] = __( 'Bridrail: I looked in the provider\'s dashboard, and no money moved', 'bridrail-for-woocommerce' );
			}
		}
		return $actions;
	}

	/** @param \WC_Order $order */
	public static function check( $order ): void {
		try {
			$state = self::till()->settle( (string) $order->get_id() );
			$order->add_order_note( "Bridrail: asked now, the payment is \"$state\"." );
		} catch ( \Throwable $error ) {
			$order->add_order_note( "Bridrail: could not ask. {$error->getMessage()}" );
		}
	}

	/** @param \WC_Order $order */
	public static function release( $order ): void {
		self::till()->release( (string) $order->get_id(), wp_get_current_user()->display_name ?: 'Somebody' );
	}
}
