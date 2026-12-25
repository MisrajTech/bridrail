<?php
namespace Opencart\Admin\Controller\Extension\Bridrail\Payment;

require_once DIR_EXTENSION . 'bridrail/system/library/boot.php';

use Bridrail\OpenCart\OrderStore;
use Bridrail\OpenCart\Setup;
use Bridrail\Shop\Money;

/**
 * Settings, and a tab on every order that was paid this way: attempts, refunds, and the two buttons for a doubtful one.
 *
 * @license GPL-3.0-or-later
 */
class Bridrail extends \Opencart\System\Engine\Controller {
	private const HERE = 'extension/bridrail/payment/bridrail';
	private const SECRETS = ['key', 'secret'];

	public function index(): void {
		$this->load->language(self::HERE);
		$this->document->setTitle($this->language->get('heading_title'));
		$token = 'user_token=' . $this->session->data['user_token'];

		$data['breadcrumbs'] = [
			['text' => $this->language->get('text_home'), 'href' => $this->url->link('common/dashboard', $token)],
			['text' => $this->language->get('text_extension'), 'href' => $this->url->link('marketplace/extension', $token . '&type=payment')],
			['text' => $this->language->get('heading_title'), 'href' => $this->url->link(self::HERE, $token)]
		];
		$data['save'] = $this->url->link(self::HERE . '.save', $token);
		$data['back'] = $this->url->link('marketplace/extension', $token . '&type=payment');

		foreach (['url', 'prefix', 'provider', 'paid_status_id', 'refunded_status_id', 'geo_zone_id', 'status', 'sort_order'] as $name) {
			$data['payment_bridrail_' . $name] = $this->config->get('payment_bridrail_' . $name);
		}
		$data['payment_bridrail_prefix'] ??= 'OC-';
		$setup = new Setup($this->registry);
		foreach (self::SECRETS as $name) {
			// The page only learns that there is one.
			$data['has_' . $name] = $setup->get($name) !== '';
		}
		$data['fixed'] = ['url' => defined('BRIDRAIL_URL'), 'key' => defined('BRIDRAIL_KEY'), 'secret' => defined('BRIDRAIL_WEBHOOK_SECRET')];
		$data['webhook'] = HTTP_CATALOG . 'index.php?route=' . self::HERE . '.webhook';
		$data['timer'] = $setup->get('secret') !== '' ? HTTP_CATALOG . 'index.php?route=' . self::HERE . '.settle&token=' . $setup->timerToken() : '';

		$this->load->model('localisation/order_status');
		$data['order_statuses'] = $this->model_localisation_order_status->getOrderStatuses();
		// "Paid" has to be a status that OpenCart itself takes for one: it moves the stock then.
		$ready = array_map('intval', array_merge((array)$this->config->get('config_processing_status'), (array)$this->config->get('config_complete_status')));
		$waiting = (int)$this->config->get('config_order_status_id');
		$data['paid_statuses'] = array_values(array_filter($data['order_statuses'], static fn (array $status): bool => in_array((int)$status['order_status_id'], $ready, true) && (int)$status['order_status_id'] !== $waiting));
		$this->load->model('localisation/geo_zone');
		$data['geo_zones'] = $this->model_localisation_geo_zone->getGeoZones();

		$data['header'] = $this->load->controller('common/header');
		$data['column_left'] = $this->load->controller('common/column_left');
		$data['footer'] = $this->load->controller('common/footer');
		$this->response->setOutput($this->load->view(self::HERE, $data));
	}

	public function save(): void {
		$this->load->language(self::HERE);
		$post = $this->request->post;
		$json = [];

		if (!$this->user->hasPermission('modify', self::HERE)) {
			$json['error'] = $this->language->get('error_permission');
		} else {
			foreach (self::SECRETS as $name) {
				// An empty field keeps what is there.
				if (trim((string)($post['payment_bridrail_' . $name] ?? '')) === '') {
					$post['payment_bridrail_' . $name] = (string)$this->config->get('payment_bridrail_' . $name);
				}
			}
			if (!defined('BRIDRAIL_WEBHOOK_SECRET') && !empty($post['payment_bridrail_status']) && strlen($post['payment_bridrail_secret']) < 16) {
				$json['error'] = $this->language->get('error_secret');
			} elseif (!defined('BRIDRAIL_URL') && !preg_match('~^https?://~', html_entity_decode((string)($post['payment_bridrail_url'] ?? '')))) {
				$json['error'] = $this->language->get('error_url');
			} elseif (!preg_match('/^[A-Za-z0-9_-]{1,20}$/', (string)($post['payment_bridrail_prefix'] ?? ''))) {
				$json['error'] = $this->language->get('error_prefix');
			} elseif (!(int)($post['payment_bridrail_paid_status_id'] ?? 0) || (int)$post['payment_bridrail_paid_status_id'] === (int)$this->config->get('config_order_status_id')) {
				$json['error'] = $this->language->get('error_paid_status');
			}
		}
		if (!$json) {
			$this->load->model('setting/setting');
			$this->model_setting_setting->editSetting('payment_bridrail', $post);
			$json['success'] = $this->language->get('text_success');
		}
		$this->json($json);
	}

	public function install(): void {
		OrderStore::install($this->db);
		$this->load->model('setting/cron');
		$this->model_setting_cron->deleteCronByCode('bridrail');
		$this->model_setting_cron->addCron('bridrail', 'Asks about payments that nobody has reported yet.', 'hour', 'extension/bridrail/cron/bridrail', true);
	}

	/** The ledger stays: it says which payments and refunds belong to your orders. */
	public function uninstall(): void {
		$this->load->model('setting/cron');
		$this->model_setting_cron->deleteCronByCode('bridrail');
	}

	/** The tab on the order page. */
	public function order(): string {
		$order_id = (int)($this->request->get['order_id'] ?? 0);
		$this->load->language(self::HERE);
		$ledger = (new OrderStore($this->registry, new Setup($this->registry)))->load((string)$order_id) + ['attempts' => [], 'refunds' => []];
		$show = static fn (array $entry): array => ['key' => $entry['key'], 'amount' => Money::toDecimal($entry['amount'], $entry['currency']) . ' ' . $entry['currency'], 'status' => $entry['status'], 'id' => $entry['id'] ?? '', 'reason' => $entry['reason'] ?? '', 'at' => date('Y-m-d H:i', $entry['at'])];

		return $this->load->view('extension/bridrail/payment/bridrail_order', [
			'attempts' => array_map($show, $ledger['attempts']),
			'refunds' => array_map($show, $ledger['refunds']),
			'paid' => in_array('paid', array_column($ledger['attempts'], 'status'), true),
			'lost' => in_array('lost', array_merge(array_column($ledger['attempts'], 'status'), array_column($ledger['refunds'], 'status')), true),
			'action' => $this->url->link(self::HERE . '.change', 'user_token=' . $this->session->data['user_token'] . '&order_id=' . $order_id)
		]);
	}

	/** Refund, ask now, or "I looked and found nothing". */
	public function change(): void {
		$this->load->language(self::HERE);
		if (!$this->user->hasPermission('modify', self::HERE)) {
			$this->json(['error' => $this->language->get('error_permission')]);
			return;
		}
		$order_id = (int)($this->request->get['order_id'] ?? 0);
		$this->load->model('sale/order');
		$info = $this->model_sale_order->getOrder($order_id);
		if (!$info || ($this->request->server['REQUEST_METHOD'] ?? '') !== 'POST') {
			$this->json(['error' => $this->language->get('error_order')]);
			return;
		}
		// Statuses and stock are moved by the catalog, so this works with a copy of the store the order belongs to.
		$this->load->model('setting/store');
		$catalog = $this->model_setting_store->createStoreInstance((int)$info['store_id'], $info['language_code'], $info['currency_code']);
		$setup = new Setup($catalog);
		$till = $setup->till();
		try {
			switch ($this->request->post['change'] ?? '') {
				case 'refund':
					$answer = $till->refund((string)$order_id, Money::toMinor(trim((string)($this->request->post['amount'] ?? '')), $info['currency_code']), html_entity_decode((string)($this->request->post['reason'] ?? ''), ENT_QUOTES, 'UTF-8'));
					(new OrderStore($catalog, $setup))->finish((string)$order_id);
					$this->json(in_array($answer['state'], ['succeeded', 'pending', 'already'], true) ? ['success' => $this->language->get('text_refund_' . $answer['state'])] : ['error' => $answer['message'] ?? $answer['state']]);
					return;
				case 'check':
					$this->json(['success' => sprintf($this->language->get('text_checked'), $till->settle((string)$order_id))]);
					return;
				case 'release':
					$this->json(['success' => sprintf($this->language->get('text_released'), $till->release((string)$order_id, trim($this->user->getUserName())))]);
					return;
				default:
					$this->json(['error' => $this->language->get('error_order')]);
			}
		} catch (\Throwable $error) {
			$this->json(['error' => $error->getMessage()]);
		}
	}

	/** @param array<string, mixed> $answer */
	private function json(array $answer): void {
		$this->response->addHeader('Content-Type: application/json');
		$this->response->setOutput(json_encode($answer, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
	}
}
