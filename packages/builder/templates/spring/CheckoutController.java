package shop;

import com.brdgpay.bridrail.Webhook;
import java.net.URI;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The routes that the page talks to. */
@RestController
class CheckoutController {
    private final Checkout checkout;
    private final Orders orders;
    private final OwnPages ownPages;
    private final String secret;

    CheckoutController(Checkout checkout, Orders orders, OwnPages ownPages, @Value("${shop.webhook-secret}") String secret) {
        this.checkout = checkout;
        this.orders = orders;
        this.ownPages = ownPages;
        this.secret = secret;
    }

    record PayRequest(String order, String method, String locale, Long amount) {}

    @GetMapping("/api/checkout/session")
    ResponseEntity<Map<String, Object>> session(@RequestParam String order) {
        return orders.find(order).map(found -> answer(200, checkout.session(found))).orElseGet(CheckoutController::notFound);
    }

    @GetMapping("/api/checkout/status")
    ResponseEntity<Map<String, Object>> status(@RequestParam String order) {
        return orders.find(order).map(found -> answer(200, checkout.statusOf(checkout.look(found)))).orElseGet(CheckoutController::notFound);
    }

    /** If your order numbers can be guessed, check in each of these that the order belongs to the customer who asks. */
    @PostMapping(path = "/api/checkout/pay", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> pay(@RequestBody PayRequest input, @RequestHeader(name = "Origin", required = false) String origin) {
        if (!ownPages.include(origin)) return answer(403, Map.of("error", "forbidden"));
        if (input.order() == null) return notFound();
        return orders.find(input.order()).map(found -> {
            Checkout.Answer made = checkout.pay(found, String.valueOf(input.method()), input.locale(), input.amount());
            return answer(made.status(), made.body());
        }).orElseGet(CheckoutController::notFound);
    }

    /** Coming back proves nothing, so the provider is asked. Some providers send the customer back with a POST. */
    @RequestMapping(path = "/api/checkout/return", method = {RequestMethod.GET, RequestMethod.POST})
    ResponseEntity<Void> comeBack(@RequestParam String order) {
        Order found = orders.find(order).orElse(null);
        if (found == null) return ResponseEntity.status(404).build();
        orders.markBack(found.id());
        checkout.look(found);
        return ResponseEntity.status(303).location(URI.create(checkout.pageOf(found))).cacheControl(CacheControl.noStore()).build();
    }

    /**
     * From the gateway. The signature covers the raw body, so it is taken as bytes and nothing parses it first. An exception answers
     * 500, and then the provider delivers again.
     */
    @PostMapping("/api/checkout/webhook")
    ResponseEntity<Void> webhook(@RequestBody byte[] body, @RequestHeader(name = Webhook.HEADER, required = false) String signature) {
        Webhook.Event event;
        try {
            event = Webhook.verify(body, signature, secret);
        } catch (Webhook.NotGenuineException error) {
            return ResponseEntity.status(401).build();
        }
        checkout.receive(event);
        return ResponseEntity.noContent().build();
    }

    static ResponseEntity<Map<String, Object>> answer(int status, Map<String, Object> body) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(body);
    }

    private static ResponseEntity<Map<String, Object>> notFound() {
        return answer(404, Map.of("error", "not_found"));
    }
}
