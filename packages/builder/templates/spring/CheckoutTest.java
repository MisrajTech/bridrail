package shop;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.brdgpay.bridrail.Client;
import com.brdgpay.bridrail.Model.CreatePaymentInput;
import com.brdgpay.bridrail.Model.GetPaymentInput;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * The whole life of an order, against a gateway of its own that only knows the practice provider "mock":
 *
 * <pre>npm test --prefix gateway</pre>
 *
 * It takes no money and contacts nobody. The last two digits of an amount choose what happens: 01 declines, 92 never answers, and
 * anything else is paid.
 */
@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:shop;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE")
class CheckoutTest {
    @Autowired CheckoutController controller;
    @Autowired StaffController staff;
    @Autowired Checkout checkout;
    @Autowired Orders orders;
    @Autowired Client gateway;

    private String newOrder(long amount) {
        return orders.create(amount, "__TEST_CURRENCY__", Details.madeUp(amount)).id();
    }

    private Order found(String id) {
        return orders.find(id).orElseThrow();
    }

    /** The practice provider only has cards: see src/test/resources/checkout.json. */
    private Map<String, Object> pay(String id) {
        return controller.pay(new CheckoutController.PayRequest(id, "card", "en", null), null).getBody();
    }

    private List<String> shipped() {
        List<String> sent = new ArrayList<>();
        checkout.shipPaidOrders(sent::add);
        return sent;
    }

    @Test
    void payComeBackAndShipOnce() {
        String id = newOrder(__AMOUNT__);
        Map<String, Object> session = controller.session(id).getBody();
        assertEquals("open", session.get("status"));
        assertEquals(true, session.get("testMode"));
        assertEquals("open", pay(id).get("status"));
        assertEquals("redirect", found(id).nextAction().type());
        var back = controller.comeBack(id);
        assertEquals(303, back.getStatusCode().value());
        assertTrue(back.getHeaders().getLocation().toString().endsWith("/orders/" + id));
        assertEquals("paid", found(id).status());
        assertEquals(__AMOUNT__, found(id).captured());

        checkout.shipPaidOrders(order -> {
            throw new IllegalStateException("warehouse down");
        });
        assertEquals(List.of(id), shipped(), "it stayed on the list");
        assertEquals(List.of(), shipped(), "and is shipped once");
        assertEquals(Map.of("status", "paid"), pay(id), "a paid order cannot be paid again");
    }

    @Test
    void theAmountComesFromTheOrder() {
        String id = newOrder(__AMOUNT__);
        assertEquals(409, controller.pay(new CheckoutController.PayRequest(id, "card", "en", 1L), null).getStatusCode().value());
        assertEquals(0, found(id).startedAt());
        assertEquals(403, controller.pay(new CheckoutController.PayRequest(id, "card", "en", null), "https://elsewhere.example").getStatusCode().value());
    }

    @Test
    void onlyOneCallerMayStartAPayment() {
        String id = newOrder(__AMOUNT__);
        assertTrue(orders.claimAttempt(id, "card", "en").isPresent());
        assertTrue(orders.claimAttempt(id, "card", "en").isEmpty());
        assertEquals(Map.of("error", "busy"), pay(id));
    }

    @Test
    void aLostAnswer() {
        String id = newOrder(__LOST__);
        for (int press = 0; press < 2; press++) assertEquals(Map.of("status", "unresolved"), pay(id), "nobody may pay again");
        assertEquals(1, found(id).attempt());
        assertEquals(List.of(), shipped());
        assertEquals(1, orders.reviews().stream().filter(review -> review.orderId().equals(id)).count());
    }

    @Test
    void aDeclinedCardCanBeTriedAgain() {
        String id = newOrder(__DECLINED__);
        pay(id);
        controller.comeBack(id);
        assertEquals("failed", found(id).status());
        assertEquals(2, found(id).attempt());
        assertNull(found(id).paymentId());
        assertEquals("open", pay(id).get("status"));
    }

    @Test
    void webhooks() throws Exception {
        String id = newOrder(__AMOUNT__);
        pay(id);
        // Two spaces that a parser would not give back.
        String body = "{\"id\": \"event-1\",  \"type\": \"payment.succeeded\", \"provider\": \"mock\", \"payment\": {\"id\": \"%s\"}}".formatted(found(id).paymentId());
        assertEquals(401, deliver(body, "somebody-elses-secret"));
        assertEquals("open", found(id).status());
        for (int time = 0; time < 2; time++) assertEquals(204, deliver(body, System.getenv("WEBHOOK_FORWARD_SECRET")));
        assertEquals("paid", found(id).status());
        assertEquals(List.of(id), shipped());
    }

    private int deliver(String body, String secret) throws Exception {
        long now = System.currentTimeMillis() / 1000;
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String signature = HexFormat.of().formatHex(mac.doFinal((now + "." + body).getBytes(StandardCharsets.UTF_8)));
        return controller.webhook(body.getBytes(StandardCharsets.UTF_8), "t=" + now + ",v1=" + signature).getStatusCode().value();
    }

    @Test
    void anotherAmountGoesToAPerson() {
        String id = newOrder(__AMOUNT__);
        String payment = gateway.createPayment(CreatePaymentInput.builder().amount(100L).currency("__TEST_CURRENCY__").reference(id).build()).id();
        checkout.settle(id, gateway.getPayment(GetPaymentInput.builder().paymentId(payment).build()));
        assertEquals("unresolved", found(id).status());
        assertEquals(List.of(), shipped());
    }

    @Test
    void refundsAreSentOnceAndNeverExceedWhatWasTaken() {
        String id = newOrder(__AMOUNT__);
        assertThrows(Orders.NotRefundableException.class, () -> checkout.refund(id, 1, null));
        pay(id);
        controller.comeBack(id);
        for (int time = 0; time < 2; time++) assertEquals(new Orders.Refund(1, 1000, "succeeded"), checkout.refund(id, 1, 1000L));
        assertEquals(1000, found(id).refunded());
        assertThrows(Orders.NotRefundableException.class, () -> checkout.refund(id, 2, __AMOUNT__L));
        checkout.refund(id, 2, null);
        assertEquals("refunded", found(id).status());
        assertEquals(List.of(), shipped(), "a refunded order is not shipped");
    }

    @Test
    void theStaffPagesAreClosed() {
        String id = newOrder(__AMOUNT__);
        assertEquals(403, staff.list("all", "").getStatusCode().value());
        assertTrue(orders.latest("open", StaffController.since("today")).stream().map(StaffController::row).anyMatch(row -> id.equals(row.get("reference"))));
    }
}
