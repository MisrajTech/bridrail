<?php
namespace Opencart\Catalog\Controller\Extension\Bridrail\Payment;

require_once DIR_EXTENSION . 'bridrail/system/library/boot.php';

use Bridrail\OpenCart\OrderStore;
use Bridrail\OpenCart\Setup;
use Bridrail\Shop\Busy;
use Bridrail\Shop\Page;

/**
 * The button at the end of the checkout, the way back, the webhook and the timer.
 *
 * @license GPL-3.0-or-later
 */
class Bridrail extends \Opencart\System\Engine\Controller {
	private const HERE = 'extension/bridrail/payment/bridrail';

	public function index(): string {
		$this->load->language(self::HERE);

		return $this->load->view(self::HERE, ['language' => $this->config->get('config_language')]);
	}

	/** The customer presses the button. Nothing about the order comes from the browser but the session. */
	public function confirm(): void {
		$this->load->language(self::HERE);
		$order_id = (int)($this->session->data['order_id'] ?? 0);

		if (!$order_id || ($this->session->data['payment_method']['code'] ?? '') !== 'bridrail.bridrail') {
			$this->json(['error' => $this->language->get('error_order')]);
			return;
		}
		$setup = new Setup($this->registry);
		try {
			$answer = $setup->till()->pay((string)$order_id);
		} catch (Busy) {
			$this->json(['error' => $this->language->get('error_busy')]);
			return;
		} catch (\Throwable $error) {
			$this->log->write("Bridrail, order $order_id: {$error->getMessage()}");
			$this->json(['error' => $this->language->get('error_start')]);
			return;
		}
		if ($answer['state'] === 'failed') {
			$this->json(['error' => $this->language->get(($answer['reason'] ?? '') === 'declined' ? 'error_declined' : 'error_start')]);
			return;
		}
		$link = fn (string $what): string => str_replace('&amp;', '&', $this->url->link(self::HERE . '.' . $what, 'language=' . $this->config->get('config_language') . "&order_id=$order_id&token=" . $setup->token($order_id)));
		$this->json(['redirect' => $answer['state'] !== 'open' ? $link('back') : ($answer['next']['type'] === 'redirect' ? $answer['next']['url'] : $link('page'))]);
	}

	/** For providers that take a form post, or show their card form in the shop. */
	public function page(): void {
		$order_id = $this->asked();
		if (!$order_id) {
			return;
		}
		$setup = new Setup($this->registry);
		$attempts = (new OrderStore($this->registry, $setup))->load((string)$order_id)['attempts'] ?? [];
		$next = $attempts ? end($attempts)['next'] ?? null : null;
		$back = str_replace('&amp;', '&', $this->url->link(self::HERE . '.back', 'language=' . $this->config->get('config_language') . "&order_id=$order_id&token=" . $setup->token($order_id)));
		if (!$next || $next['type'] === 'redirect') {
			$this->response->redirect($back);
		}
		$this->response->addHeader('Cache-Control: no-store');
		$this->response->setOutput(Page::render($next, $back, (string)$this->config->get('config_language')));
	}

	/** The customer is back. That proves nothing, so ask. */
	public function back(): void {
		$order_id = $this->asked();
		if (!$order_id) {
			return;
		}
		$this->load->language(self::HERE);
		try {
			$state = (new Setup($this->registry))->till()->settle((string)$order_id);
		} catch (\Throwable) {
			$state = 'checking';
		}
		$language = 'language=' . $this->config->get('config_language');
		if ($state === 'paid') {
			// Empties the cart, and says thank you.
			$this->response->redirect(str_replace('&amp;', '&', $this->url->link('checkout/success', $language)));
		}
		if ($state === 'checking' && (int)($this->session->data['order_id'] ?? 0) === $order_id) {
			$this->cart->clear();
			unset($this->session->data['order_id'], $this->session->data['payment_method'], $this->session->data['payment_methods']);
		}
		$this->document->setTitle($this->language->get('heading_' . $state));
		$this->response->addHeader('Cache-Control: no-store');
		$this->response->setOutput($this->load->view('extension/bridrail/payment/bridrail_result', [
			'heading' => $this->language->get('heading_' . $state),
			'text' => sprintf($this->language->get('text_' . $state), $order_id),
			'button' => $this->language->get($state === 'checking' ? 'button_home' : 'button_again'),
			'href' => $state === 'checking' ? $this->url->link('common/home', $language) : $this->url->link('checkout/checkout', $language),
			'header' => $this->load->controller('common/header'),
			'footer' => $this->load->controller('common/footer')
		]));
	}

	public function webhook(): void {
		$setup = new Setup($this->registry);
		try {
			[$status, $word] = $setup->till()->webhook((string)file_get_contents('php://input', false, null, 0, 1_000_000), $this->request->server['HTTP_X_BRIDRAIL_SIGNATURE'] ?? null, $setup->get('secret'));
		} catch (\Throwable $error) {
			$this->log->write("Bridrail webhook: {$error->getMessage()}");
			[$status, $word] = [500, 'failed'];
		}
		http_response_code($status);
		$this->json(['result' => $word]);
	}

	/** For cron on your server, every few minutes. The settings page shows the whole address. */
	public function settle(): void {
		if (!hash_equals((new Setup($this->registry))->timerToken(), (string)($this->request->get['token'] ?? ''))) {
			http_response_code(404);
			$this->json(['error' => 'not_found']);
			return;
		}
		$this->json(['settled' => $this->load->controller('extension/bridrail/cron/bridrail.run')]);
	}

	private function asked(): int {
		$order_id = (int)($this->request->get['order_id'] ?? 0);
		$setup = new Setup($this->registry);
		if ($order_id && $setup->ready() && hash_equals($setup->token($order_id), (string)($this->request->get['token'] ?? ''))) {
			return $order_id;
		}
		http_response_code(404);
		$this->json(['error' => 'not_found']);

		return 0;
	}

	/** @param array<string, mixed> $answer */
	private function json(array $answer): void {
		$this->response->addHeader('Content-Type: application/json');
		$this->response->addHeader('Cache-Control: no-store');
		$this->response->setOutput(json_encode($answer, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
	}
}
