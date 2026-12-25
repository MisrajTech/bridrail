package shop;

import com.brdgpay.bridrail.Model.Address;
import com.brdgpay.bridrail.Model.Customer;
import com.brdgpay.bridrail.Model.Item;
import java.util.List;

/** What the providers may ask for. See the README for what yours insist on. */
public record Details(Customer customer, Address billing, Address shipping, List<Item> items) {
    /** For a demo order and for the tests. Your shop sends the customer's own. */
    static Details madeUp(long amount) {
        return new Details(
            Customer.builder().firstName("Test").lastName("Customer").email("test@example.com").phone("__PHONE__").registeredAt("2025-01-01").build(),
            Address.builder().line1("Test Street 1").city("Test City").postalCode("12211").country("__COUNTRY__").build(),
            null,
            List.of(Item.builder().name("Test item").quantity(1L).unitAmount(amount).category("Other").build()));
    }
}
