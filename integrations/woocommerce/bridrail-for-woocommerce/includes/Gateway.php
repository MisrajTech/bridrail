<?php
/**
 * The way to pay that customers see, and its settings.
 *
 * @package Bridrail\WooCommerce
 */

declare(strict_types=1);

namespace Bridrail\WooCommerce;

use Bridrail\Shop\Busy;
use Bridrail\Shop\Money;

defined( 'ABSPATH' ) || exit;

final class Gateway extends \WC_Payment_Gateway {
	public const ID = 'bridrail';

	public function __construct() {
		$this->id                 = self::ID;
		$this->method_title       = 'Bridrail';
		$this->method_description = __( 'Customers pay on the page of your own payment provider. Which provider that is, you decide in your Bridrail gateway.', 'bridrail-for-woocommerce' );
		$this->has_fields         = false;
		$this->supports           = array( 'products', 'refunds' );
		$this->init_form_fields();
		$this->init_settings();
		$this->title       = $this->get_option( 'title' );
		$this->description = $this->get_option( 'description' );
		add_action( 'woocommerce_update_options_payment_gateways_' . $this->id, array( $this, 'process_admin_options' ) );
		add_action( 'woocommerce_thankyou_' . $this->id, array( $this, 'thank_you' ) );
	}

	public function init_form_fields(): void {
		$fixed             = static fn ( string $name ): array => defined( $name ) ? array( 'disabled' => true, 'placeholder' => sprintf( /* translators: %s: name of a constant */ __( 'Set by %s in wp-config.php', 'bridrail-for-woocommerce' ), $name ) ) : array();
		$this->form_fields = array(
			'enabled'     => array( 'title' => __( 'Enable', 'bridrail-for-woocommerce' ), 'type' => 'checkbox', 'label' => __( 'Offer this way to pay', 'bridrail-for-woocommerce' ), 'default' => 'no' ),
			'title'       => array( 'title' => __( 'Name', 'bridrail-for-woocommerce' ), 'type' => 'text', 'default' => __( 'Pay online', 'bridrail-for-woocommerce' ), 'desc_tip' => true, 'description' => __( 'What the customer reads at the checkout.', 'bridrail-for-woocommerce' ) ),
			'description' => array( 'title' => __( 'Description', 'bridrail-for-woocommerce' ), 'type' => 'textarea', 'default' => __( 'You pay on a secure page and come straight back.', 'bridrail-for-woocommerce' ) ),
			'url'         => array( 'title' => __( 'Gateway address', 'bridrail-for-woocommerce' ), 'type' => 'text', 'default' => '', 'description' => __( 'For example http://127.0.0.1:8080. Keep the gateway on a private network.', 'bridrail-for-woocommerce' ) ) + $fixed( 'BRIDRAIL_URL' ),
			'key'         => array( 'title' => __( 'Gateway key', 'bridrail-for-woocommerce' ), 'type' => 'password', 'default' => '', 'description' => __( 'GATEWAY_API_KEY of the gateway. It never reaches a browser of a customer. Best kept in wp-config.php as BRIDRAIL_KEY.', 'bridrail-for-woocommerce' ) ) + $fixed( 'BRIDRAIL_KEY' ),
			'secret'      => array( 'title' => __( 'Webhook secret', 'bridrail-for-woocommerce' ), 'type' => 'password', 'default' => '', 'description' => sprintf( /* translators: %s: web address */ __( 'WEBHOOK_FORWARD_SECRET of the gateway. Its WEBHOOK_FORWARD_URL is %s', 'bridrail-for-woocommerce' ), '<code>' . esc_html( Plugin::address( 'bridrail_webhook' ) ) . '</code>' ) ) + $fixed( 'BRIDRAIL_WEBHOOK_SECRET' ),
			'prefix'      => array( 'title' => __( 'Reference prefix', 'bridrail-for-woocommerce' ), 'type' => 'text', 'default' => 'WC-', 'description' => __( 'In front of the order number at the provider. Give every shop its own, and do not change it later.', 'bridrail-for-woocommerce' ) ),
			'provider'    => array( 'title' => __( 'Provider', 'bridrail-for-woocommerce' ), 'type' => 'text', 'default' => '', 'description' => __( 'For example tap. Empty: the gateway chooses.', 'bridrail-for-woocommerce' ) ),
		);
	}

	public function is_available(): bool {
		return parent::is_available() && Plugin::ready() && Money::knows( get_woocommerce_currency() );
	}

	/** @param int $order_id */
	public function process_payment( $order_id ): array {
		$order = wc_get_order( $order_id );
		try {
			$answer = Plugin::till()->pay( (string) $order_id );
		} catch ( Busy ) {
			return $this->stop( __( 'Your payment is already being started. Wait a moment, then try again.', 'bridrail-for-woocommerce' ) );
		} catch ( \Throwable $error ) {
			// Whatever it was, no page was opened. The next attempt looks first.
			wc_get_logger()->critical( "Order $order_id: {$error->getMessage()}", array( 'source' => 'bridrail' ) );
			return $this->stop( __( 'The payment could not be started. Nothing was taken.', 'bridrail-for-woocommerce' ) );
		}
		switch ( $answer['state'] ) {
			case 'open':
				return array( 'result' => 'success', 'redirect' => 'redirect' === $answer['next']['type'] ? $answer['next']['url'] : Plugin::address( 'bridrail_page', $order ) );
			case 'paid':
			case 'checking':
				// The page they land on says which of the two it is.
				return array( 'result' => 'success', 'redirect' => $this->get_return_url( $order ) );
			default:
				return $this->stop( 'declined' === ( $answer['reason'] ?? '' ) ? __( 'The payment was declined. Try another way to pay.', 'bridrail-for-woocommerce' ) : __( 'The payment could not be started. Nothing was taken.', 'bridrail-for-woocommerce' ) );
		}
	}

	/** @return array{result: string} */
	private function stop( string $message ): array {
		wc_add_notice( $message, 'error' );
		return array( 'result' => 'failure' );
	}

	/**
	 * @param int         $order_id
	 * @param string|null $amount
	 * @param string      $reason
	 * @return bool|\WP_Error
	 */
	public function process_refund( $order_id, $amount = null, $reason = '' ) {
		$order = wc_get_order( $order_id );
		try {
			$answer = Plugin::till()->refund( (string) $order_id, Money::toMinor( (string) $amount, $order->get_currency() ), (string) $reason );
		} catch ( Busy | \InvalidArgumentException $error ) {
			return new \WP_Error( 'bridrail_refund', $error->getMessage() );
		}
		if ( 'succeeded' === $answer['state'] || 'pending' === $answer['state'] ) {
			$order->add_order_note( sprintf( 'Bridrail: refund %1$s of %2$s %3$s, %4$s (%5$s).', $answer['refund']['key'], $amount, $order->get_currency(), $answer['state'], $answer['refund']['id'] ) );
			return true;
		}
		$order->add_order_note( "Bridrail: refund of $amount {$order->get_currency()}: {$answer['message']}" );
		return new \WP_Error( 'bridrail_refund_' . $answer['state'], $answer['message'] );
	}

	/** @param int $order_id */
	public function thank_you( $order_id ): void {
		$order = wc_get_order( $order_id );
		if ( $order && ! $order->get_date_paid() ) {
			echo '<p class="woocommerce-info" role="status">' . esc_html__( 'We are still checking your payment. Please do not pay again: we will email you as soon as it is confirmed.', 'bridrail-for-woocommerce' ) . '</p>';
		}
	}
}
