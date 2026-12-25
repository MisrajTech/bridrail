package com.brdgpay.bridrail;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Verifies what the gateway forwards. */
public final class Webhook {
    /** The header that carries the signature. */
    public static final String HEADER = "X-Bridrail-Signature";

    private static final Pattern SIGNATURE = Pattern.compile("t=(\\d{1,12}),v1=([0-9a-f]{64})");
    private static final Duration TOLERANCE = Duration.ofMinutes(5);

    private Webhook() {}

    /** Handle each id once: providers deliver again. */
    public record Event(String id, String type, String provider, Model.Payment payment, Model.Refund refund) {}

    /** The webhook is not genuine. Answer 401 and ignore its content. */
    public static final class NotGenuineException extends Exception {
        private static final long serialVersionUID = 1L;

        NotGenuineException(String message) {
            super(message);
        }
    }

    /** Returns the event if it is genuine. Pass the body exactly as it arrived. */
    public static Event verify(byte[] body, String signature, String secret) throws NotGenuineException {
        return verify(body, signature, secret, Instant.now());
    }

    static Event verify(byte[] body, String signature, String secret, Instant now) throws NotGenuineException {
        if (secret == null || secret.length() < 16) throw new IllegalArgumentException("The webhook secret must have at least 16 characters");
        Matcher match = SIGNATURE.matcher(signature == null ? "" : signature);
        if (!match.matches()) throw new NotGenuineException("The signature is missing or malformed");
        byte[] expected;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update((match.group(1) + ".").getBytes(StandardCharsets.UTF_8));
            expected = mac.doFinal(body);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
        if (!MessageDigest.isEqual(expected, HexFormat.of().parseHex(match.group(2)))) throw new NotGenuineException("The signature does not match");
        if (Duration.between(Instant.ofEpochSecond(Long.parseLong(match.group(1))), now).abs().compareTo(TOLERANCE) > 0) throw new NotGenuineException("The webhook is too old");
        try {
            return Json.read(new String(body, StandardCharsets.UTF_8), Event.class);
        } catch (Json.InvalidException error) {
            throw new NotGenuineException("The body is not an event");
        }
    }
}
