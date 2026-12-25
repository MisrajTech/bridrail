package shop;

import com.brdgpay.bridrail.Client;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class ShopApplication {
    public static void main(String[] args) {
        SpringApplication.run(ShopApplication.class, args);
    }

    /** Talks to the gateway. The address and the key come from BRIDRAIL_URL and BRIDRAIL_KEY. */
    @Bean
    Client gateway() {
        return Client.fromEnvironment();
    }

    /** With {@code --demo-order}: makes one order to try the checkout with, and prints its address. */
    @Bean
    @ConditionalOnProperty("demo-order")
    CommandLineRunner demoOrder(Orders orders, Checkout checkout) {
        return arguments -> System.out.println(checkout.pageOf(orders.create(__AMOUNT__, "__CURRENCY__", Details.madeUp(__AMOUNT__))));
    }
}
