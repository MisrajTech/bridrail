package shop;

import com.brdgpay.bridrail.Model.NextAction;
import java.time.Duration;

/**
 * One order, and what is known about its payment. Change it only through {@link Orders}.
 *
 * @param amount whole minor units: 15000 is SAR 150.00 and KWD 15.000
 * @param status open, processing, paid, failed, unresolved or refunded
 * @param attempt goes up when a try has ended, and names the payment at the gateway
 * @param startedAt milliseconds, as every time here; 0 for "not yet"
 * @param paidWith the payment that paid for this order: refunds go back through it
 */
public record Order(
    String id, long amount, String currency, Details details, String status, int attempt, String method, String locale, long startedAt,
    String paymentId, String lastPaymentId, String provider, NextAction nextAction, boolean cameBack, String declined, String paidWith,
    long captured, long refunded, long createdAt, long paidAt) {

    /** How long a payment page is taken to be open. Providers keep theirs for longer. */
    private static final Duration PAGE_OPEN = Duration.ofMinutes(10);

    /** The customer can still be led back to the payment page, instead of to a second one. */
    boolean pageIsOpen() {
        return nextAction != null && !cameBack && System.currentTimeMillis() - startedAt < PAGE_OPEN.toMillis();
    }

    boolean isFinal() {
        return status.equals("paid") || status.equals("refunded");
    }
}
