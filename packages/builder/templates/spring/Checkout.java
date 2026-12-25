package shop;

import com.brdgpay.bridrail.Client;
import com.brdgpay.bridrail.Model.CapturePaymentInput;
import com.brdgpay.bridrail.Model.CreatePaymentInput;
import com.brdgpay.bridrail.Model.GetPaymentInput;
import com.brdgpay.bridrail.Model.Item;
import com.brdgpay.bridrail.Model.Payment;
import com.brdgpay.bridrail.Model.PaymentMethod;
import com.brdgpay.bridrail.Model.PaymentStatus;
import com.brdgpay.bridrail.Model.RefundPaymentInput;
import com.brdgpay.bridrail.PaymentException;
import com.brdgpay.bridrail.Webhook;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Which ways to pay there are, starting a payment, and what a payment means for its order.
 *
 * <p>The page talks to this, this talks to the gateway, and the gateway to the payment provider. No card number and no provider
 * key ever comes here.
 */
@Service
public class Checkout {
    /** After these it is not certain that nothing happened, whatever else the error says. */
    private static final Set<String> UNSURE = Set.of("provider_error", "idempotency_in_progress", "idempotency_conflict");

    /** Every try makes a payment at a provider. */
    private static final int MOST_ATTEMPTS = 20;

    private static final Logger log = LoggerFactory.getLogger(Checkout.class);

    private final Orders orders;
    private final Client gateway;
    private final String base;
    private final boolean testMode;
    private final Settings settings;

    Checkout(
        Orders orders, Client gateway, ObjectMapper json,
        @Value("${shop.url}") String base, @Value("${shop.environment}") String environment) throws IOException {
        this.orders = orders;
        this.gateway = gateway;
        this.base = base;
        this.testMode = !environment.equals("production");
        try (InputStream file = Checkout.class.getResourceAsStream("/checkout.json")) {
            this.settings = json.readValue(file, Settings.class);
        }
    }

    /** checkout.json: how the checkout looks and which ways to pay it offers. */
    record Settings(String country, List<Method> methods, Map<String, Object> session) {}

    record Method(String id, List<String> includes, Integer split, String paymentMethod) {}

    /** The HTTP status and the body. */
    record Answer(int status, Map<String, Object> body) {}

    /** What the page needs to know. Nothing about the customer, and no name of a provider. */
    Map<String, Object> session(Order before) {
        Order order = look(before);
        List<Item> items = Optional.ofNullable(order.details().items()).orElse(List.of());
        Map<String, Object> session = statusOf(order);
        session.put("order", Map.of(
            "id", order.id(), "amount", order.amount(), "currency", order.currency(),
            "items", items.stream().map(item -> Map.of("name", item.name(), "quantity", item.quantity(), "unitAmount", item.unitAmount())).toList()));
        session.put("methods", settings.methods().stream().map(method -> new Method(method.id(), method.includes(), method.split(), null)).toList());
        session.put("testMode", testMode);
        session.putAll(settings.session());
        return session;
    }

    Map<String, Object> statusOf(Order order) {
        Map<String, Object> status = new LinkedHashMap<>();
        status.put("status", order.status());
        if (order.status().equals("failed") && order.declined() != null) status.put("declined", order.declined());
        return status;
    }

    /**
     * Starts a payment, or leads back to the page that is still open. The amount is the order's.
     *
     * @param seen what the customer was shown, or null
     */
    Answer pay(Order before, String methodId, String locale, Long seen) {
        // Look before a second attempt: the customer may have paid on the page they left. If nobody can say, nobody pays.
        Order order;
        try {
            order = lookStrictly(before);
        } catch (PaymentException error) {
            return new Answer(200, Map.of("status", "processing"));
        }
        if (!order.status().equals("open") && !order.status().equals("failed")) return new Answer(200, Map.of("status", order.status()));
        if (seen != null && seen != order.amount()) return refused(409, "changed");
        if (method(methodId).isEmpty()) return refused(409, "method_unavailable");
        if (order.paymentId() != null) {
            if (methodId.equals(order.method()) && order.pageIsOpen()) return started(order);
            orders.endAttempt(order.id(), order.paymentId(), "open", null);
        }
        if (order.attempt() > MOST_ATTEMPTS) return refused(409, "none");

        // The order is the lock: of all who press at this moment, on whatever server, one goes on.
        Order claimed = orders.claimAttempt(order.id(), methodId, "ar".equals(locale) ? "ar" : "en").orElse(null);
        if (claimed == null) return refused(409, "busy");
        Payment payment;
        try {
            payment = gateway.createPayment(requestFor(claimed));
        } catch (PaymentException error) {
            return notStarted(claimed, error);
        }
        orders.saveStarted(claimed, payment);
        if (payment.nextAction() == null) settle(claimed.id(), payment);
        Order now = orders.find(claimed.id()).orElseThrow();
        return now.nextAction() == null ? new Answer(200, Map.of("status", now.status())) : started(now);
    }

    private Optional<Method> method(String id) {
        return settings.methods().stream().filter(method -> method.id().equals(id)).findFirst();
    }

    private CreatePaymentInput requestFor(Order order) {
        Details details = order.details();
        String direct = method(order.method()).map(Method::paymentMethod).orElse(null);
        return CreatePaymentInput.builder()
            .amount(order.amount()).currency(order.currency()).reference(order.id())
            .returnUrl(base + "/api/checkout/return?order=" + order.id()).locale(order.locale()).country(settings.country())
            .paymentMethod(direct == null ? null : PaymentMethod.valueOf(direct.toUpperCase(Locale.ROOT)))
            .customer(details.customer()).billing(details.billing()).shipping(details.shipping()).items(details.items())
            // Names this try. Sent again, it is the same payment, even if this server died in between.
            .idempotencyKey(order.id() + "/payment-" + order.attempt())
            .build();
    }

    String pageOf(Order order) {
        return base + "/orders/" + order.id();
    }

    private Answer started(Order order) {
        return new Answer(200, Map.of("status", "open", "next", order.nextAction(), "resultUrl", pageOf(order)));
    }

    private static Answer refused(int status, String error) {
        return new Answer(status, Map.of("error", error));
    }

    private Answer notStarted(Order order, PaymentException error) {
        log.error("The payment for order {} was not started: {}", order.id(), error.code(), error);
        if (error.code().equals("gateway_unreachable")) {
            // Our own gateway. It remembers this try by its key, so the next press sends the same one again.
            orders.repeatAttempt(order);
            return refused(502, "provider_unavailable");
        }
        if (!certain(error)) {
            // The provider may have made a payment. Nobody may pay again, and no other provider is asked.
            orders.markUnresolved(order.id(), "attempt " + order.attempt(), "Nobody knows whether a payment was made");
            return new Answer(200, Map.of("status", "unresolved"));
        }
        orders.releaseAttempt(order);
        return error.code().equals("declined") ? refused(402, "declined") : refused(502, "provider_unavailable");
    }

    private static boolean certain(PaymentException error) {
        return !error.outcomeIsUnknown() && !UNSURE.contains(error.code());
    }

    /**
     * Asks the provider how the last payment stands, and writes down what that means. A provider that is away must not look like
     * one that says no: then the order stays what it is.
     */
    Order look(Order order) {
        try {
            return lookStrictly(order);
        } catch (PaymentException error) {
            log.error("Order {} could not be checked: {}", order.id(), error.code());
            return orders.find(order.id()).orElse(order);
        }
    }

    private Order lookStrictly(Order order) {
        String paymentId = order.paymentId() == null && order.status().equals("failed") ? order.lastPaymentId() : order.paymentId();
        if (paymentId == null || order.isFinal()) return order;
        settle(order.id(), gateway.getPayment(GetPaymentInput.builder().paymentId(paymentId).build()));
        return orders.find(order.id()).orElse(order);
    }

    /** What a payment means for its order. The return, the webhook and the jobs all end here. */
    void settle(String id, Payment payment) {
        Order order = orders.find(id).orElse(null);
        if (order == null) {
            log.error("{} reports a payment for an order this shop does not know: {}", payment.provider(), id);
            return;
        }
        boolean fits = payment.amount() != null && payment.amount() == order.amount() && order.currency().equals(payment.currency());
        PaymentStatus status = payment.status();
        //@if !later
        if (status == PaymentStatus.AUTHORIZED && fits && !order.isFinal()) {
            // Pay-later companies only reserve the money. This takes it, once, whoever comes first. Until the answer is here the
            // order is being checked, so that nobody can pay again.
            orders.markProcessing(id);
            String key = id + "/capture-" + payment.id();
            payment = gateway.capturePayment(CapturePaymentInput.builder().paymentId(payment.id()).idempotencyKey(key.substring(0, Math.min(200, key.length()))).build());
            status = payment.status();
        }
        boolean taken = status == PaymentStatus.SUCCEEDED || status == PaymentStatus.PARTIALLY_REFUNDED;
        //@else
        // Reserved money counts as paid here: it is taken when the parcel leaves. See shipPaidOrders.
        boolean taken = status == PaymentStatus.SUCCEEDED || status == PaymentStatus.PARTIALLY_REFUNDED || status == PaymentStatus.AUTHORIZED;
        //@end
        if (taken && fits && orders.markPaid(id, Optional.ofNullable(payment.transactionId()).orElse(payment.id()), order.amount())) return;
        switch (status) {
            case SUCCEEDED, PARTIALLY_REFUNDED, AUTHORIZED -> unexplained(id, payment);
            case REFUNDED -> orders.markRefunded(id);
            case PROCESSING, UNKNOWN -> orders.markProcessing(id);
            case FAILED, CANCELED, EXPIRED, VOIDED -> orders.endAttempt(id, payment.id(), "failed", whyDeclined(payment));
            case REQUIRES_ACTION -> { } // Nothing has happened yet.
        }
    }

    private static String whyDeclined(Payment payment) {
        if (payment.failure() == null) return null;
        return Optional.ofNullable(payment.failure().reason()).orElse(payment.failure().code());
    }

    private void unexplained(String id, Payment payment) {
        String paidWith = orders.find(id).map(Order::paidWith).orElse(null);
        if (paidWith != null && (paidWith.equals(payment.id()) || paidWith.equals(payment.transactionId()))) return; // The same payment again.
        orders.markUnresolved(id, payment.id(), paidWith == null ? "Another amount was paid than the order's" : "Paid twice. Return this payment");
    }

    /** A genuine webhook. It is only a hint: they come late and out of order, so the provider is asked again. */
    void receive(Webhook.Event event) {
        if (event.payment() == null) return;
        Payment payment = gateway.getPayment(GetPaymentInput.builder().paymentId(event.payment().id()).build());
        String reference = Optional.ofNullable(payment.reference()).orElse(event.payment().reference());
        if (reference != null) settle(reference, payment);
    }

    /**
     * Returns money.
     *
     * @param number counts the refunds you decided on for this order; each one is sent once
     * @param amount in whole minor units; with null, everything that is left goes back
     */
    public Orders.Refund refund(String id, int number, Long amount) {
        Orders.StartedRefund started = orders.startRefund(id, number, amount);
        Orders.Refund refund = started.refund();
        if (started.known()) {
            // "started" without an end: somebody is sending it now, or was cut off. The money may be on its way.
            return refund.status().equals("started") ? new Orders.Refund(number, refund.amount(), "unknown") : refund;
        }
        String status;
        try {
            status = gateway.refundPayment(RefundPaymentInput.builder()
                .paymentId(orders.find(id).orElseThrow().paidWith()).amount(refund.amount()).idempotencyKey(id + "/refund-" + number).build())
                .status().name().toLowerCase(Locale.ROOT);
        } catch (PaymentException error) {
            orders.finishRefund(id, number, certain(error) ? "failed" : "unknown");
            if (certain(error)) throw error;
            // The money may be on its way back. Look in the provider's dashboard before anybody refunds again.
            return new Orders.Refund(number, refund.amount(), "unknown");
        }
        orders.finishRefund(id, number, status);
        return new Orders.Refund(number, refund.amount(), status);
    }

    /**
     * If the warehouse is down, the order stays on the list, and the next run tries again. {@code ship} has to be safe to repeat:
     * give the order number to the warehouse and to the e-mail service as their key.
     */
    void shipPaidOrders(Consumer<String> ship) {
        for (Order order : orders.toShip()) {
            try {
                //@if later
                takeReserved(order);
                //@end
                ship.accept(order.id());
                orders.markShipped(order.id());
            } catch (RuntimeException error) {
                log.error("Not shipped yet: {}", order.id(), error);
            }
        }
    }
    //@if later

    /** Takes the reserved money when the parcel leaves. It looks first, so a repeat takes nothing twice. */
    private void takeReserved(Order order) {
        Payment payment = gateway.getPayment(GetPaymentInput.builder().paymentId(order.paidWith()).build());
        if (payment.status() == PaymentStatus.AUTHORIZED) {
            payment = gateway.capturePayment(CapturePaymentInput.builder().paymentId(order.paidWith()).idempotencyKey(order.id() + "/capture").build());
        }
        if (payment.status() != PaymentStatus.SUCCEEDED) throw new IllegalStateException("The money was not taken: the payment is " + payment.status());
    }
    //@end

    /** For the customer who never came back while no webhook arrived. */
    void settleOpenOrders() {
        orders.toSettle().forEach(this::look);
    }
}
