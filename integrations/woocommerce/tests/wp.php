<?php
// Looks into a WordPress on this machine for live.test.mjs: php wp.php <what> [json]

$_SERVER['HTTP_HOST'] = '127.0.0.1:' . getenv('LAB_PORT');
$_SERVER['REQUEST_URI'] = '/';
define('WP_ADMIN', true);
require getenv('WP_ROOT') . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';
wp_set_current_user(1);
$input = json_decode($argv[2] ?? '{}', true);
$tell = static function (WC_Order $order): array {
    $notes = wc_get_order_notes(['order_id' => $order->get_id()]);
    return ['status' => $order->get_status(), 'paid' => $order->get_date_paid() !== null, 'total' => $order->get_total(), 'refunded' => $order->get_total_refunded(), 'transaction' => $order->get_transaction_id(),
        'attempts' => array_column(Bridrail\WooCommerce\Ledger::read($order->get_id())['attempts'] ?? [], 'status'), 'refunds' => array_column(Bridrail\WooCommerce\Ledger::read($order->get_id())['refunds'] ?? [], 'status'),
        'key' => $order->get_order_key(), 'notes' => array_map(static fn ($note) => $note->content, $notes), 'completed' => count(array_filter($notes, static fn ($note) => str_contains($note->content, 'Payment via')))];
};
$answer = match ($argv[1]) {
    'setup' => (static function () use ($input) {
        foreach (['woocommerce/woocommerce.php', 'bridrail-for-woocommerce/bridrail-for-woocommerce.php'] as $plugin) {
            $result = activate_plugin($plugin);
            if (is_wp_error($result)) {
                return ['error' => $result->get_error_message()];
            }
        }
        update_option('woocommerce_currency', 'SAR');
        update_option('woocommerce_default_country', 'SA');
        update_option('woocommerce_coming_soon', 'no');
        update_option('woocommerce_enable_guest_checkout', 'yes');
        update_option('woocommerce_calc_taxes', 'no');
        update_option('woocommerce_bridrail_settings', ['enabled' => 'yes', 'title' => 'Pay online', 'description' => 'Safe', 'url' => $input['url'], 'key' => $input['key'], 'secret' => $input['secret'], 'prefix' => $input['prefix'], 'provider' => $input['provider'] ?? '']);
        update_option('permalink_structure', '');
        return ['version' => WC_VERSION, 'wordpress' => get_bloginfo('version')];
    })(),
    'storage' => (static function () use ($input) {
        // High-Performance Order Storage, on or off.
        $tables = wc_get_container()->get(Automattic\WooCommerce\Internal\DataStores\Orders\DataSynchronizer::class);
        if (!$tables->check_orders_table_exists()) {
            $tables->create_database_tables();
        }
        // It can only be changed once both storages say the same.
        for ($i = 0; $i < 20 && ($batch = $tables->get_next_batch_to_process(250)); $i += 1) {
            $tables->process_batch($batch);
        }
        update_option('woocommerce_custom_orders_table_enabled', $input['hpos'] ? 'yes' : 'no');
        return ['hpos' => get_option('woocommerce_custom_orders_table_enabled')];
    })(),
    'using' => ['hpos' => Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled(), 'compatible' => array_values(array_intersect(['custom_order_tables', 'cart_checkout_blocks'], Automattic\WooCommerce\Utilities\FeaturesUtil::get_compatible_features_for_plugin('bridrail-for-woocommerce/bridrail-for-woocommerce.php')['compatible'] ?? []))],
    'product' => (static function () use ($input) {
        $product = new WC_Product_Simple();
        $product->set_name('Dates');
        $product->set_regular_price($input['price']);
        $product->set_virtual(!empty($input['virtual']));
        $product->set_manage_stock(true);
        $product->set_stock_quantity(1000);
        return ['id' => $product->save()];
    })(),
    'order' => (static function () use ($input) {
        $order = wc_create_order();
        $order->add_product(wc_get_product($input['product']), 1);
        $order->set_address(['first_name' => 'Noura', 'last_name' => 'S', 'email' => 'noura@example.com', 'phone' => '0501234567', 'address_1' => 'King Fahd Road', 'city' => 'Riyadh', 'postcode' => '12271', 'country' => 'SA'], 'billing');
        $order->set_payment_method('bridrail');
        $order->set_payment_method_title('Pay online');
        $order->calculate_totals();
        $order->save();
        return ['id' => $order->get_id()];
    })(),
    'pay' => (static function () use ($input) {
        wc_load_cart();
        $gateway = WC()->payment_gateways()->payment_gateways()['bridrail'];
        return $gateway->process_payment($input['id']) + ['notices' => array_column(wc_get_notices('error'), 'notice')];
    })(),
    'look' => $tell(wc_get_order($input['id'])),
    'settle' => (static function () use ($input, $tell) { do_action('bridrail_settle_open_orders'); return $tell(wc_get_order($input['id'])); })(),
    'refund' => (static function () use ($input) {
        $made = wc_create_refund(['order_id' => $input['id'], 'amount' => $input['amount'], 'reason' => 'damaged', 'refund_payment' => true]);
        return is_wp_error($made) ? ['error' => $made->get_error_code(), 'message' => $made->get_error_message()] : ['id' => $made->get_id()];
    })(),
    'action' => (static function () use ($input, $tell) { $order = wc_get_order($input['id']); $offered = array_keys(apply_filters('woocommerce_order_actions', [], $order)); do_action('woocommerce_order_action_' . $input['name'], $order); return ['offered' => $offered] + $tell(wc_get_order($input['id'])); })(),
    'cancel' => (static function () use ($input) { return ['cancel' => apply_filters('woocommerce_cancel_unpaid_order', true, wc_get_order($input['id']))]; })(),
    'classic-page' => ['id' => wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Classic', 'post_content' => '[woocommerce_checkout]'])],
    'arabic' => (static function () { switch_to_locale('ar'); unload_textdomain('bridrail-for-woocommerce'); load_textdomain('bridrail-for-woocommerce', WP_PLUGIN_DIR . '/bridrail-for-woocommerce/languages/bridrail-for-woocommerce-ar.mo', 'ar'); return ['text' => __('Pay online', 'bridrail-for-woocommerce')]; })(),
};
echo "\n", json_encode($answer, JSON_UNESCAPED_UNICODE), "\n";
