package shop;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** What has to happen even if nobody opens a page. */
@Component
class Jobs {
    private static final Logger log = LoggerFactory.getLogger(Jobs.class);

    private final Checkout checkout;

    Jobs(Checkout checkout) {
        this.checkout = checkout;
    }

    @Scheduled(fixedDelay = 60_000)
    void run() {
        checkout.settleOpenOrders();
        // Replace this with your warehouse. The order number is its key, so that a repeat ships nothing twice.
        checkout.shipPaidOrders(id -> log.info("Ship {}", id));
    }
}
