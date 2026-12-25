"""Writes a very small Spring for test/prove.ts, where Maven Central cannot be reached: the annotations and classes that the generated
files use. JdbcClient runs the real SQL on the SQLite of Python's standard library. It shows that the files compile and run, not
that they run in Spring itself.   python3 stubs.py <directory>"""
import sys
from pathlib import Path

out = Path(sys.argv[1])


def put(name: str, body: str) -> None:
    package, _, cls = name.rpartition(".")
    path = out / package.replace(".", "/") / f"{cls}.java"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"package {package};\n{body}\n")


R = "@java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME) public @interface "
W, S = "org.springframework.web.bind.annotation.", "org.springframework."
for name, body in {
    "org.springframework.boot.autoconfigure.SpringBootApplication": "",
    "org.springframework.scheduling.annotation.EnableScheduling": "",
    "org.springframework.context.annotation.Bean": "",
    "org.springframework.boot.autoconfigure.condition.ConditionalOnProperty": "String value();",
    "org.springframework.stereotype.Repository": "", "org.springframework.stereotype.Service": "", "org.springframework.stereotype.Component": "", "org.springframework.stereotype.Controller": "",
    "org.springframework.beans.factory.annotation.Value": "String value();", "org.springframework.beans.factory.annotation.Autowired": "",
    "org.springframework.scheduling.annotation.Scheduled": "long fixedDelay();",
    W + "RestController": "", W + "RequestBody": "", W + "PathVariable": "",
    W + "GetMapping": "String[] value();", W + "PostMapping": 'String[] value() default {}; String[] path() default {}; String consumes() default "";',
    W + "RequestMapping": "String[] path(); RequestMethod[] method();", W + "RequestHeader": "String name(); boolean required();", W + "RequestParam": 'String defaultValue() default "";',
    "org.junit.jupiter.api.Test": "", "org.springframework.boot.test.context.SpringBootTest": "String[] properties();",
}.items():
    put(name, f"{R}{name.rpartition('.')[2]} {{ {body} }}")
put(W + "RequestMethod", "public enum RequestMethod { GET, POST }")
put(S + "http.MediaType", 'public class MediaType { public static final String APPLICATION_JSON_VALUE = "application/json"; }')
put(S + "http.CacheControl", "public class CacheControl { public static CacheControl noStore() { return new CacheControl(); } }")
put(S + "http.HttpStatusCode", "public record HttpStatusCode(int value) {}")
put(S + "http.HttpHeaders", "public class HttpHeaders { java.net.URI location; public java.net.URI getLocation() { return location; } }")
put(S + "http.ResponseEntity", """public class ResponseEntity<T> {
  private final int status; private final T body; private final HttpHeaders headers;
  ResponseEntity(int status, T body, HttpHeaders headers) { this.status = status; this.body = body; this.headers = headers; }
  public HttpStatusCode getStatusCode() { return new HttpStatusCode(status); } public T getBody() { return body; } public HttpHeaders getHeaders() { return headers; }
  public static Builder status(int status) { return new Builder(status); } public static Builder noContent() { return new Builder(204); }
  public static class Builder { int status; HttpHeaders headers = new HttpHeaders(); Builder(int status) { this.status = status; }
    public Builder location(java.net.URI to) { headers.location = to; return this; } public Builder cacheControl(CacheControl c) { return this; }
    public <T> ResponseEntity<T> build() { return new ResponseEntity<>(status, null, headers); } public <T> ResponseEntity<T> body(T body) { return new ResponseEntity<>(status, body, headers); } } }""")
put(S + "boot.CommandLineRunner", "public interface CommandLineRunner { void run(String... args) throws Exception; }")
put(S + "boot.SpringApplication", "public class SpringApplication { public static void run(Class<?> c, String[] args) {} }")
put("org.slf4j.Logger", "public class Logger { public void info(String t, Object... a) {} public void error(String t, Object... a) {} }")
put("org.slf4j.LoggerFactory", "public class LoggerFactory { public static Logger getLogger(Class<?> c) { return new Logger(); } }")
put("org.junit.jupiter.api.Assertions", """public class Assertions {
  public static void assertEquals(Object a, Object b) { assertEquals(a, b, ""); }
  public static void assertEquals(Object a, Object b, String why) { if (a instanceof Integer x) a = x.longValue(); if (b instanceof Integer y) b = y.longValue(); if (!java.util.Objects.equals(a, b)) throw new AssertionError(why + ": " + b + " instead of " + a); }
  public static void assertTrue(boolean ok) { if (!ok) throw new AssertionError("not true"); } public static void assertNull(Object a) { if (a != null) throw new AssertionError(a + " instead of null"); }
  public interface Work { void run() throws Throwable; }
  public static <T extends Throwable> T assertThrows(Class<T> type, Work work) { try { work.run(); } catch (Throwable error) { if (type.isInstance(error)) return type.cast(error); throw new AssertionError(error); } throw new AssertionError("nothing was thrown"); } }""")
put(S + "transaction.support.TransactionTemplate", """public class TransactionTemplate {
  private final org.springframework.jdbc.core.simple.JdbcClient db; public TransactionTemplate(org.springframework.jdbc.core.simple.JdbcClient db) { this.db = db; }
  public <T> T execute(java.util.function.Function<Object, T> work) { db.sql("BEGIN IMMEDIATE").update(); try { T made = work.apply(this); db.sql("COMMIT").update(); return made; } catch (RuntimeException error) { db.sql("ROLLBACK").update(); throw error; } }
  public void executeWithoutResult(java.util.function.Consumer<Object> work) { execute(status -> { work.accept(status); return null; }); } }""")
put(S + "jdbc.core.simple.JdbcClient", '''import com.fasterxml.jackson.databind.ObjectMapper; import java.io.*; import java.lang.reflect.Proxy; import java.sql.*; import java.util.*;
public class JdbcClient {
  static final String SCRIPT = """
import json, sqlite3, sys
db = sqlite3.connect(":memory:", isolation_level=None); db.row_factory = sqlite3.Row
for line in sys.stdin:
    ask = json.loads(line)
    try:
        if "a" not in ask: db.executescript(ask["q"]); out = {"r": [], "n": 0}
        else: cur = db.execute(ask["q"], ask["a"]); out = {"r": [dict(row) for row in cur.fetchall()], "n": cur.rowcount}
    except Exception as e: out = {"e": str(e)}
    print(json.dumps(out), flush=True)
""";
  public interface RowMapper<T> { T mapRow(ResultSet row, int index) throws SQLException; }
  private final BufferedWriter in; private final BufferedReader out; private final ObjectMapper json = new ObjectMapper();
  public JdbcClient(String schema) throws IOException { Process p = new ProcessBuilder("python3", "-I", "-c", SCRIPT).redirectError(ProcessBuilder.Redirect.INHERIT).start(); in = p.outputWriter(); out = p.inputReader(); ask(Map.of("q", schema)); }
  synchronized Map<?, ?> ask(Map<String, Object> what) { try { in.write(json.writeValueAsString(what)); in.newLine(); in.flush(); Map<?, ?> r = json.readValue(out.readLine(), Map.class); if (r.get("e") != null) throw new IllegalStateException(r.get("e") + ": " + what.get("q")); return r; } catch (IOException e) { throw new UncheckedIOException(e); } }
  public Statement sql(String text) { return new Statement(text); }
  public class Statement { private final String text; private final Map<String, Object> values = new HashMap<>(); Statement(String text) { this.text = text; }
    public Statement param(String name, Object value) { if (!text.contains(":" + name)) throw new IllegalArgumentException("no :" + name); values.put(name, value); return this; }
    public int update() { return (Integer) ask(new HashMap<>(Map.of("q", text, "a", values))).get("n"); }
    public <T> Found<T> query(RowMapper<T> mapper) { List<T> all = new ArrayList<>(); for (Object row : (List<?>) ask(new HashMap<>(Map.of("q", text, "a", values))).get("r")) try { all.add(mapper.mapRow(result((Map<?, ?>) row), all.size())); } catch (SQLException e) { throw new IllegalStateException(e); } return new Found<>(all); } }
  public record Found<T>(List<T> list) { public Optional<T> optional() { return list.stream().findFirst(); } }
  static ResultSet result(Map<?, ?> row) { return (ResultSet) Proxy.newProxyInstance(JdbcClient.class.getClassLoader(), new Class<?>[] {ResultSet.class}, (self, method, args) -> { if (!row.containsKey(args[0])) throw new SQLException("no column " + args[0]); Object v = row.get(args[0]); return switch (method.getName()) { case "getString" -> v; case "getLong" -> ((Number) v).longValue(); case "getInt" -> ((Number) v).intValue(); case "getBoolean" -> ((Number) v).intValue() == 1; default -> throw new SQLException(method.getName()); }; }); } }''')
put("shop.StandIn", '''import com.brdgpay.bridrail.Client; import com.fasterxml.jackson.databind.ObjectMapper; import java.nio.file.*; import org.junit.jupiter.api.Test; import org.springframework.jdbc.core.simple.JdbcClient; import org.springframework.transaction.support.TransactionTemplate;
public class StandIn { public static void main(String[] args) throws Exception { int failed = 0;
  for (var method : CheckoutTest.class.getDeclaredMethods()) { if (method.getAnnotation(Test.class) == null) continue;
    var db = new JdbcClient(Files.readString(Path.of(args[0], "src/main/resources/schema.sql"))); var json = new ObjectMapper(); var base = System.getenv("PUBLIC_URL");
    var test = new CheckoutTest(); test.gateway = Client.fromEnvironment(); test.orders = new Orders(db, new TransactionTemplate(db), json); test.checkout = new Checkout(test.orders, test.gateway, json, base, "sandbox");
    var own = new OwnPages(base); test.controller = new CheckoutController(test.checkout, test.orders, own, System.getenv("WEBHOOK_FORWARD_SECRET")); test.staff = new StaffController(test.orders, test.checkout, own);
    method.setAccessible(true); try { method.invoke(test); System.out.println("ok " + method.getName()); } catch (java.lang.reflect.InvocationTargetException e) { failed++; System.out.println("FAILED " + method.getName() + ": " + e.getCause()); e.getCause().printStackTrace(System.out); } }
  System.exit(failed); } }''')
