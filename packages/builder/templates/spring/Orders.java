package shop;

import com.brdgpay.bridrail.Model.NextAction;
import com.brdgpay.bridrail.Model.Payment;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Every change of an order. Keep the conditions in each WHERE: they are what keeps two servers, or a slow answer, from paying
 * or shipping twice.
 */
@Repository
public class Orders {
    /** No call of the gateway takes this long. Whoever began and was silent for longer has died. */
    private static final Duration ABANDONED = Duration.ofMinutes(2);

    private static final Logger log = LoggerFactory.getLogger(Orders.class);

    private final JdbcClient db;
    private final TransactionTemplate transaction;
    private final ObjectMapper json;

    Orders(JdbcClient db, TransactionTemplate transaction, ObjectMapper json) {
        this.db = db;
        this.transaction = transaction;
        this.json = json;
    }

    /** Money that goes back, counted by the shop. */
    public record Refund(int number, long amount, String status) {}

    /** {@code known}: this refund was written down before, so it is not sent again. */
    record StartedRefund(Refund refund, boolean known) {}

    public record Review(String orderId, String paymentId, String reason) {}

    /** This refund cannot be made, and nothing was sent. */
    public static final class NotRefundableException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        NotRefundableException(String message) {
            super(message);
        }
    }

    /**
     * Called by your cart, with prices from your own catalogue. The number cannot be guessed, because whoever has it can open
     * the order.
     */
    public Order create(long amount, String currency, Details details) {
        byte[] random = new byte[12];
        new SecureRandom().nextBytes(random);
        String id = "o_" + HexFormat.of().formatHex(random);
        db.sql("INSERT INTO shop_orders (id, amount, currency, details, created_at) VALUES (:id, :amount, :currency, :details, :now)")
            .param("id", id).param("amount", amount).param("currency", currency).param("details", write(details)).param("now", now()).update();
        return find(id).orElseThrow();
    }

    public Optional<Order> find(String id) {
        return db.sql("SELECT * FROM shop_orders WHERE id = :id").param("id", id).query(this::order).optional();
    }

    /**
     * The order, for the one caller that may ask for a payment. A try that was begun and abandoned is taken up as it was.
     */
    Optional<Order> claimAttempt(String id, String method, String locale) {
        int claimed = db.sql("""
                UPDATE shop_orders SET
                    pay_method = CASE WHEN started_at = 0 THEN :method ELSE pay_method END,
                    locale = CASE WHEN started_at = 0 THEN :locale ELSE locale END,
                    started_at = :now, status = 'open', declined = NULL
                WHERE id = :id AND status IN ('open', 'failed') AND payment_id IS NULL AND started_at < :abandoned
                """)
            .param("method", method).param("locale", locale).param("now", now()).param("id", id).param("abandoned", now() - ABANDONED.toMillis()).update();
        return claimed == 1 ? find(id) : Optional.empty();
    }

    /** Before the customer leaves to pay. */
    void saveStarted(Order order, Payment payment) {
        db.sql("""
                UPDATE shop_orders SET payment_id = :payment, provider = :provider, next_action = :next, came_back = FALSE
                WHERE id = :id AND attempt = :attempt
                """)
            .param("payment", payment.id()).param("provider", payment.provider()).param("next", payment.nextAction() == null ? null : write(payment.nextAction()))
            .param("id", order.id()).param("attempt", order.attempt()).update();
    }

    /** The provider certainly made no payment. The next try gets a name of its own. */
    void releaseAttempt(Order order) {
        db.sql("UPDATE shop_orders SET started_at = 0, attempt = attempt + 1 WHERE id = :id AND attempt = :attempt AND payment_id IS NULL")
            .param("id", order.id()).param("attempt", order.attempt()).update();
    }

    /** The gateway was not reached. The next press sends the very same try again. */
    void repeatAttempt(Order order) {
        db.sql("UPDATE shop_orders SET started_at = 1 WHERE id = :id AND attempt = :attempt AND payment_id IS NULL")
            .param("id", order.id()).param("attempt", order.attempt()).update();
    }

    /**
     * This payment is over. A slow look at an old payment must not erase a newer one, so it names the payment it means.
     */
    void endAttempt(String id, String paymentId, String status, String declined) {
        db.sql("""
                UPDATE shop_orders SET status = :status, declined = :declined, attempt = attempt + 1, last_payment_id = payment_id,
                    payment_id = NULL, next_action = NULL, started_at = 0
                WHERE id = :id AND payment_id = :payment AND status IN ('open', 'processing', 'failed')
                """)
            .param("status", status).param("declined", declined).param("id", id).param("payment", paymentId).update();
    }

    /** The customer has been back from the payment page, which most providers do not open twice. */
    void markBack(String id) {
        db.sql("UPDATE shop_orders SET came_back = TRUE WHERE id = :id").param("id", id).update();
    }

    /**
     * True for the one call that turns the order to paid. "Paid" and "to ship" are one write, so that a paid order cannot be
     * forgotten.
     */
    boolean markPaid(String id, String paymentId, long captured) {
        return db.sql("""
                UPDATE shop_orders SET status = 'paid', paid_with = :payment, captured = :captured, to_ship = TRUE, paid_at = :now
                WHERE id = :id AND status IN ('open', 'processing', 'failed', 'unresolved') AND paid_with IS NULL
                """)
            .param("payment", paymentId).param("captured", captured).param("now", now()).param("id", id).update() == 1;
    }

    void markProcessing(String id) {
        db.sql("UPDATE shop_orders SET status = 'processing' WHERE id = :id AND status IN ('open', 'failed')").param("id", id).update();
    }

    void markRefunded(String id) {
        db.sql("UPDATE shop_orders SET status = 'refunded' WHERE id = :id").param("id", id).update();
    }

    /**
     * Nobody may pay again until a person has looked. A paid order stays paid. Send this to whoever looks after payments.
     */
    void markUnresolved(String id, String paymentId, String reason) {
        db.sql("UPDATE shop_orders SET status = 'unresolved' WHERE id = :id AND status IN ('open', 'processing', 'failed')").param("id", id).update();
        int added = db.sql("""
                INSERT INTO shop_reviews (order_id, payment_id, reason, created_at) VALUES (:id, :payment, :reason, :now)
                ON CONFLICT DO NOTHING
                """)
            .param("id", id).param("payment", paymentId).param("reason", reason).param("now", now()).update();
        if (added == 1) log.error("For a person: {} {} {}", id, paymentId, reason);
    }

    public List<Review> reviews() {
        return db.sql("SELECT order_id, payment_id, reason FROM shop_reviews ORDER BY created_at")
            .query((row, index) -> new Review(row.getString("order_id"), row.getString("payment_id"), row.getString("reason"))).list();
    }

    List<Order> toShip() {
        return db.sql("SELECT * FROM shop_orders WHERE to_ship = TRUE AND status = 'paid' ORDER BY paid_at").query(this::order).list();
    }

    void markShipped(String id) {
        db.sql("UPDATE shop_orders SET to_ship = FALSE WHERE id = :id").param("id", id).update();
    }

    /** A payment was started, and its end is not known. */
    List<Order> toSettle() {
        return db.sql("""
                SELECT * FROM shop_orders WHERE status IN ('open', 'processing', 'unresolved') AND payment_id IS NOT NULL
                ORDER BY created_at LIMIT 200
                """).query(this::order).list();
    }

    /**
     * Writes a refund down before it is sent. The same number is the same refund. Without an amount, everything that is left
     * goes back. The order is locked by the write that comes first, so two refunds at once cannot return more than was taken.
     */
    StartedRefund startRefund(String id, int number, Long amount) {
        return transaction.execute(status -> {
            db.sql("UPDATE shop_orders SET refunded = refunded WHERE id = :id").param("id", id).update();
            Optional<Refund> known = db.sql("SELECT amount, status FROM shop_refunds WHERE order_id = :id AND number = :number")
                .param("id", id).param("number", number)
                .query((row, index) -> new Refund(number, row.getLong("amount"), row.getString("status"))).optional();
            if (known.isPresent()) return new StartedRefund(known.get(), true);
            Order order = find(id).filter(found -> found.paidWith() != null)
                .orElseThrow(() -> new NotRefundableException("Only a paid order can be refunded"));
            long left = order.captured() - order.refunded();
            long value = amount == null ? left : amount;
            if (value <= 0 || value > left) throw new NotRefundableException("Cannot return " + value + ": " + left + " is left");
            db.sql("INSERT INTO shop_refunds (order_id, number, amount, status) VALUES (:id, :number, :amount, 'started')")
                .param("id", id).param("number", number).param("amount", value).update();
            countRefunds(id);
            return new StartedRefund(new Refund(number, value, "started"), false);
        });
    }

    void finishRefund(String id, int number, String result) {
        transaction.executeWithoutResult(status -> {
            db.sql("UPDATE shop_refunds SET status = :status WHERE order_id = :id AND number = :number")
                .param("status", result).param("id", id).param("number", number).update();
            countRefunds(id);
        });
    }

    /**
     * Everything but a refused refund counts as money that went back. An order that got all of it back is not shipped.
     */
    private void countRefunds(String id) {
        db.sql("""
                UPDATE shop_orders SET refunded = (SELECT COALESCE(SUM(amount), 0) FROM shop_refunds WHERE order_id = :id AND status <> 'failed')
                WHERE id = :id
                """).param("id", id).update();
        db.sql("""
                UPDATE shop_orders SET status = CASE WHEN refunded >= captured THEN 'refunded' ELSE 'paid' END
                WHERE id = :id AND status IN ('paid', 'refunded')
                """).param("id", id).update();
    }

    /** For the pages of the staff: newest first. */
    List<Order> latest(String status, long since) {
        return db.sql("""
                SELECT * FROM shop_orders WHERE (:status = 'all' OR status = :status) AND created_at >= :since
                ORDER BY created_at DESC LIMIT 200
                """).param("status", status).param("since", since).query(this::order).list();
    }

    private Order order(ResultSet row, int index) throws SQLException {
        String next = row.getString("next_action");
        return new Order(
            row.getString("id"), row.getLong("amount"), row.getString("currency"), read(row.getString("details"), Details.class),
            row.getString("status"), row.getInt("attempt"), row.getString("pay_method"), row.getString("locale"), row.getLong("started_at"),
            row.getString("payment_id"), row.getString("last_payment_id"), row.getString("provider"), next == null ? null : read(next, NextAction.class),
            row.getBoolean("came_back"), row.getString("declined"), row.getString("paid_with"), row.getLong("captured"), row.getLong("refunded"),
            row.getLong("created_at"), row.getLong("paid_at"));
    }

    private static long now() {
        return System.currentTimeMillis();
    }

    private String write(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException error) {
            throw new IllegalArgumentException(error);
        }
    }

    private <T> T read(String text, Class<T> type) {
        try {
            return json.readValue(text, type);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException(error);
        }
    }
}
