package shop;

import com.brdgpay.bridrail.PaymentException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** What the people who run the shop may see and do. */
@RestController
class StaffController {
    private static final Set<String> FILTERS = Set.of("all", "open", "processing", "paid", "failed", "unresolved", "refunded");
    private static final Map<String, Integer> DAYS = Map.of("today", 0, "week", 6, "month", 29);

    private final Orders orders;
    private final Checkout checkout;
    private final OwnPages ownPages;

    StaffController(Orders orders, Checkout checkout, OwnPages ownPages) {
        this.orders = orders;
        this.checkout = checkout;
        this.ownPages = ownPages;
    }

    /**
     * Who may see every order and send money back. Nobody, until you write it: with Spring Security, ask for the signed-in user here, and
     * return true only for your own staff.
     */
    private boolean isStaff() {
        return false;
    }

    @GetMapping("/api/staff/orders")
    ResponseEntity<Map<String, Object>> list(@RequestParam(defaultValue = "all") String filter, @RequestParam(defaultValue = "") String period) {
        if (!isStaff()) return CheckoutController.answer(403, Map.of("error", "forbidden"));
        if (!FILTERS.contains(filter)) return CheckoutController.answer(400, Map.of("error", "unknown_filter"));
        return CheckoutController.answer(200, Map.of("orders", orders.latest(filter, since(period)).stream().map(StaffController::row).toList()));
    }

    record RefundRequest(Integer number, Long amount) {}

    @PostMapping(path = "/api/staff/orders/{id}/refunds", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> refund(
        @PathVariable String id, @RequestBody RefundRequest input, @RequestHeader(name = "Origin", required = false) String origin) {
        if (!isStaff() || !ownPages.include(origin)) return CheckoutController.answer(403, Map.of("error", "forbidden"));
        if (input.number() == null || input.number() < 1) return CheckoutController.answer(400, Map.of("error", "number_required"));
        try {
            return CheckoutController.answer(200, Map.of("refund", checkout.refund(id, input.number(), input.amount())));
        } catch (Orders.NotRefundableException error) {
            return CheckoutController.answer(409, Map.of("error", error.getMessage()));
        } catch (PaymentException error) {
            return CheckoutController.answer(502, Map.of("error", error.code()));
        }
    }

    /** Only what the pages show. Names, addresses and phone numbers stay here. */
    static Map<String, Object> row(Order order) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("reference", order.id());
        row.put("status", order.status());
        row.put("amount", order.amount());
        row.put("currency", order.currency());
        row.put("method", order.method());
        row.put("provider", order.provider());
        row.put("createdAt", Instant.ofEpochMilli(order.createdAt()).toString());
        row.put("paidAt", order.paidAt() == 0 ? null : Instant.ofEpochMilli(order.paidAt()).toString());
        row.put("refunded", order.refunded());
        row.put("attempts", order.paymentId() != null || order.paidWith() != null ? order.attempt() : order.attempt() - 1);
        return row;
    }

    /** Midnight, as many days ago, where the shop is. */
    static long since(String period) {
        Integer days = DAYS.get(period);
        ZoneId zone = ZoneId.of("__TIME_ZONE__");
        return days == null ? 0 : LocalDate.now(zone).minusDays(days).atStartOfDay(zone).toInstant().toEpochMilli();
    }
}
