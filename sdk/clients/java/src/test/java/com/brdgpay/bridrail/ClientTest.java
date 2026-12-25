package com.brdgpay.bridrail;


import com.brdgpay.bridrail.Model.*;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;

/** The scenario every client passes, against a real gateway: node scripts/test-clients.mjs java. No test library needed. */
final class ClientTest {
    public static void main(String[] args) throws Exception {
        takesAndReturnsAPayment();
        errorsSayWhatHappened();
        refusesAnHttpClientThatWouldPassTheKeyOn();
        verifiesWebhooks();
        readsJsonStrictly();
        System.out.println("ok");
    }

    private interface Work { void run() throws Exception; }

    private static void assertTrue(boolean condition) { if (!condition) throw new AssertionError(); }
    private static void assertFalse(boolean condition) { assertTrue(!condition); }
    private static void assertNotNull(Object value) { assertTrue(value != null); }
    private static void assertEquals(Object expected, Object actual) { assertEquals(expected, actual, ""); }
    private static void assertEquals(Object expected, Object actual, String why) { if (!expected.equals(actual)) throw new AssertionError("expected " + expected + ", got " + actual + " " + why); }
    private static <E extends Exception> E assertThrows(Class<E> type, Work work) {
        try {
            work.run();
        } catch (Exception error) {
            if (type.isInstance(error)) return type.cast(error);
            throw new AssertionError("expected " + type.getSimpleName(), error);
        }
        throw new AssertionError("expected " + type.getSimpleName());
    }

    static void readsJsonStrictly() throws Exception {
        assertEquals("a\"\\\n\u00e9\ud83d\ude00", Json.parse("\"a\\\"\\\\\\n\\u00e9\\ud83d\\ude00\""));
        assertEquals("{\"a\":[1,-2.5,true,null],\"b\":{}}", Json.write(Json.parse(" { \"a\" : [1, -2.5, true, null], \"b\": {} } ")));
        assertEquals("\"\\u000a\\\"\"", Json.write("\n\""));
        for (String bad : new String[] {"", "{", "[1,]", "{\"a\":}", "01", "1.", "\"\\x\"", "\"\\u12\"", "tru", "1 2", "99999999999999999999", "[".repeat(100000), "\"a"}) assertThrows(Json.InvalidException.class, () -> Json.parse(bad));
        Payment later = Json.read("{\"id\":\"x\",\"status\":\"teleported\",\"new\":[]}", Payment.class);
        assertEquals(PaymentStatus.UNKNOWN, later.status());
        assertThrows(Json.InvalidException.class, () -> Json.read("{\"amount\":\"150\"}", Payment.class));
    }

    private static final String RUN = System.getenv("BRIDRAIL_RUN") + "-java";

    private static CreatePaymentInput.Builder order(String suffix) {
        return CreatePaymentInput.builder().amount(15000L).currency("SAR").reference(RUN + suffix);
    }

    private static PaymentException fails(String code, Work work) {
        PaymentException error = assertThrows(PaymentException.class, work);
        assertEquals(code, error.code(), error.getMessage());
        return error;
    }

    static void takesAndReturnsAPayment() {
        Client client = Client.fromEnvironment();
        assertTrue(client.listProviders(ListProvidersInput.builder().country("SA").paymentMethod(PaymentMethod.MADA).build()).providers().stream().anyMatch(provider -> provider.id().equals("moyasar")));
        SimulatePaymentResult simulation = client.simulatePayment(SimulatePaymentInput.builder().amount(15000L).currency("SAR").reference(RUN).customer(Customer.builder().firstName("Noura").build()).build());
        assertTrue(simulation.accepted());
        assertEquals("allowed", simulation.policy().decision());

        CreatePaymentInput input = order("-1").description("طلب رقم ١").build();
        Payment created = client.createPayment(input);
        assertEquals(PaymentStatus.REQUIRES_ACTION, created.status());
        assertTrue(created.nextAction().url().startsWith("https://"));
        Payment again = client.createPayment(input);
        assertEquals(created.id(), again.id());
        assertTrue(again.replayed());
        assertEquals(PaymentStatus.SUCCEEDED, client.getPayment(GetPaymentInput.builder().paymentId(created.id()).build()).status());
        assertEquals(5000L, client.refundPayment(RefundPaymentInput.builder().paymentId(created.id()).amount(5000L).build()).amount());
        Payment held = client.createPayment(order("-2").capture(false).build());
        assertEquals(10000L, client.capturePayment(CapturePaymentInput.builder().paymentId(held.id()).amount(10000L).build()).amount());
    }

    static void errorsSayWhatHappened() {
        Client client = Client.fromEnvironment();
        assertEquals(400, fails("invalid_request", () -> client.createPayment(order("-x").amount(0L).build())).status());
        PaymentException lost = fails("ambiguous_outcome", () -> client.createPayment(order("-3").amount(15092L).build()));
        assertTrue(lost.outcomeIsUnknown());
        assertNotNull(lost.nextStep());
        Client agent = new Client(System.getenv("BRIDRAIL_URL"), System.getenv("BRIDRAIL_AGENT_KEY"));
        fails("limit_exceeded", () -> agent.createPayment(order("-4").build()));
        Client nobody = new Client("http://127.0.0.1:1", "k");
        assertTrue(fails("gateway_unreachable", () -> nobody.createPayment(order("-x").build())).outcomeIsUnknown());
        assertFalse(fails("gateway_unreachable", () -> nobody.getPayment(GetPaymentInput.builder().paymentId("x").build())).outcomeIsUnknown());
        assertThrows(IllegalArgumentException.class, () -> client.getPayment(GetPaymentInput.builder().build()));
        assertFalse(client.toString().contains(System.getenv("BRIDRAIL_KEY")));
    }

    static void refusesAnHttpClientThatWouldPassTheKeyOn() {
        HttpClient following = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).build();
        assertThrows(IllegalArgumentException.class, () -> new Client("http://x", "k", following, Duration.ofSeconds(1)));
    }

    static final String SECRET = "forwarding-secret-0123456789";
    static final String BODY = "{\"id\":\"evt-1\",\"type\":\"payment.succeeded\",\"provider\":\"mock\",\"payment\":{\"id\":\"mock:1\",\"provider\":\"mock\",\"status\":\"succeeded\",\"description\":\"طلب\"}}";
    static final String SIGNATURE = "t=1767225600,v1=64a9b17233609d67bd0789adad1cb2725e4a53622c70a46c76c8f82c2045dc8f";

    static void verifiesWebhooks() throws Exception {
        Instant now = Instant.ofEpochSecond(1767225700);
        byte[] body = BODY.getBytes(StandardCharsets.UTF_8);
        assertEquals(PaymentStatus.SUCCEEDED, Webhook.verify(body, SIGNATURE, SECRET, now).payment().status());
        assertNotGenuine((BODY + " ").getBytes(StandardCharsets.UTF_8), SIGNATURE, now);
        assertNotGenuine(body, SIGNATURE, now.plusSeconds(3600));
        for (String signature : new String[] {null, "", "t=1,v1=0", SIGNATURE + "\n", SIGNATURE.replace("5600", "5601")}) assertNotGenuine(body, signature, now);
        assertThrows(IllegalArgumentException.class, () -> Webhook.verify(body, SIGNATURE, "", now));
    }

    private static void assertNotGenuine(byte[] body, String signature, Instant now) {
        assertThrows(Webhook.NotGenuineException.class, () -> Webhook.verify(body, signature, SECRET, now));
    }
}
