package com.brdgpay.bridrail;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.StringJoiner;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Talks to a gateway. Safe to share between threads.
 *
 * <p>Nothing is retried. Sending the same request again is safe: the gateway returns the first result.
 */
public final class Client extends Operations {
    private static final Pattern PLACE = Pattern.compile("\\{(\\w+)}");

    private final String url;
    private final String key;
    private final HttpClient http;
    private final Duration timeout;

    public Client(String url, String key) {
        // Redirects are not followed by default: one would send the key to another address.
        this(url, key, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(), Duration.ofSeconds(60));
    }

    /** With an HTTP client of your own. Do not let it follow redirects: the key would go along. */
    public Client(String url, String key, HttpClient http, Duration timeout) {
        if (key == null || key.isBlank()) throw new IllegalArgumentException("Pass a key, or set BRIDRAIL_KEY");
        if (http.followRedirects() != HttpClient.Redirect.NEVER) throw new IllegalArgumentException("The HTTP client must not follow redirects");
        this.url = url.replaceAll("/+$", "");
        this.key = key;
        this.http = http;
        this.timeout = timeout;
    }

    /** Reads {@code BRIDRAIL_URL} and {@code BRIDRAIL_KEY}. */
    public static Client fromEnvironment() {
        String url = System.getenv("BRIDRAIL_URL");
        return new Client(url == null ? "http://127.0.0.1:8080" : url, System.getenv("BRIDRAIL_KEY"));
    }

    @Override
    public String toString() {
        return "Client[url=" + url + "]";
    }

    @Override
    <T> T call(String method, String path, Object input, Class<T> output) {
        Map<String, Object> fields = Json.fields(input);
        String filled = PLACE.matcher(path).replaceAll(match -> {
            String value = String.valueOf(fields.getOrDefault(match.group(1), ""));
            fields.remove(match.group(1));
            if (value.isEmpty()) throw new IllegalArgumentException(match.group(1) + " is required");
            return Matcher.quoteReplacement(encode(value));
        });
        boolean get = method.equals("GET");
        if (get && !fields.isEmpty()) {
            StringJoiner query = new StringJoiner("&", "?", "");
            fields.forEach((name, value) -> query.add(encode(name) + "=" + encode(value instanceof Enum<?> constant ? constant.name().toLowerCase(Locale.ROOT) : value.toString())));
            filled += query;
        }
        HttpRequest request = HttpRequest.newBuilder(URI.create(url + filled)).timeout(timeout)
            .header("Authorization", "Bearer " + key).header("Accept", "application/json").header("Content-Type", "application/json").header("User-Agent", "bridrail-java/" + Model.VERSION)
            .method(method, get ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(Json.write(fields), StandardCharsets.UTF_8)).build();
        HttpResponse<String> answer;
        try {
            answer = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException error) {
            throw unreachable(get, error);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw unreachable(get, error);
        }
        int status = answer.statusCode();
        try {
            if (status >= 200 && status < 300) return Json.read(answer.body(), output);
            if (Json.parse(answer.body()) instanceof Map<?, ?> body && body.get("error") instanceof Map<?, ?> problem) throw new PaymentException(status, Json.names(problem), null);
        } catch (Json.InvalidException error) {
            throw problem(status, "invalid_answer", "The gateway's answer could not be read", "unknown", error);
        }
        throw problem(status, "invalid_answer", "The gateway answered " + status, "unknown", null);
    }

    private static PaymentException unreachable(boolean get, Exception cause) {
        return problem(0, "gateway_unreachable", "No answer from the gateway: " + cause, get ? "not_processed" : "unknown", cause);
    }

    private static PaymentException problem(int status, String code, String message, String outcome, Throwable cause) {
        Map<String, Object> details = new HashMap<>(Map.of("code", code, "message", message, "outcome", outcome));
        if (status == 0) details.put("nextStep", "Send the same request again. If the first one arrived, the gateway returns its result.");
        return new PaymentException(status, details, cause);
    }

    private static String encode(String text) {
        return URLEncoder.encode(text, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
