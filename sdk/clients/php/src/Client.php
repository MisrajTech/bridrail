<?php

declare(strict_types=1);

namespace Bridrail;

/**
 * Talks to a gateway. The address and key come from BRIDRAIL_URL and BRIDRAIL_KEY unless you
 * pass them. Nothing is retried: sending the same request again is safe, and returns the first result.
 */
final class Client extends Operations
{
    private readonly string $url;
    private readonly string $key;

    public function __construct(?string $url = null, #[\SensitiveParameter] ?string $key = null, private readonly int $timeout = 60)
    {
        $this->url = rtrim($url ?: (getenv('BRIDRAIL_URL') ?: 'http://127.0.0.1:8080'), '/');
        $this->key = $key ?: (getenv('BRIDRAIL_KEY') ?: throw new \InvalidArgumentException('Pass a key, or set BRIDRAIL_KEY'));
    }

    /** @return array<string, mixed> Without the key. */
    public function __debugInfo(): array
    {
        return ['url' => $this->url];
    }

    protected function call(string $method, string $path, array $input): array
    {
        $path = preg_replace_callback('/\{(\w+)\}/', static function (array $match) use (&$input): string {
            $value = (string) ($input[$match[1]] ?? '');
            if ($value === '') {
                throw new \InvalidArgumentException("{$match[1]} is required");
            }
            unset($input[$match[1]]);
            return rawurlencode($value);
        }, $path);
        $headers = ['Authorization: Bearer ' . $this->key, 'Accept: application/json', 'User-Agent: bridrail-php/' . self::VERSION];
        $options = [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $this->timeout, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS_STR => 'http,https'];
        if ($method === 'GET') {
            if ($input !== []) {
                $path .= '?' . http_build_query(array_map(static fn (mixed $value): mixed => is_bool($value) ? ($value ? 'true' : 'false') : $value, $input), '', '&', PHP_QUERY_RFC3986);
            }
        } else {
            $headers[] = 'Content-Type: application/json';
            $options[CURLOPT_POST] = true;
            $options[CURLOPT_POSTFIELDS] = json_encode((object) $input, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }
        $curl = curl_init($this->url . $path);
        curl_setopt_array($curl, $options + [CURLOPT_HTTPHEADER => $headers]);
        $body = curl_exec($curl);
        if ($body === false) {
            throw new PaymentException(0, [
                'code' => 'gateway_unreachable', 'message' => 'No answer from the gateway: ' . curl_error($curl), 'outcome' => $method === 'GET' ? 'not_processed' : 'unknown',
                'nextStep' => 'Send the same request again. If the first one arrived, the gateway returns its result.',
            ]);
        }
        $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        $answer = json_decode((string) $body, true);
        if ($status >= 200 && $status < 300 && is_array($answer)) {
            return $answer;
        }
        throw new PaymentException($status, is_array($answer['error'] ?? null) ? $answer['error'] : ['code' => 'invalid_answer', 'message' => "The gateway answered $status without an error it can explain", 'outcome' => 'unknown']);
    }
}
