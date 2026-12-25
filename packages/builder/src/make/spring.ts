// Spring Boot: a whole application.
import { SDK_VERSION } from '../registry.ts';
import type { Stack } from './gateway.ts';
import { file, json, render, type Context } from './kit.ts';

export function spring(context: Context): Stack {
  const { design, flags, names } = context;
  const put = (template: string, path: string, en: string, ar: string) => file(path, render(`spring/${template}`, flags, names), en, ar);
  const at = 'src/main/java/shop/';
  const starter = (name: string, scope = '') => `    <dependency>\n      <groupId>org.springframework.boot</groupId>\n      <artifactId>spring-boot-starter-${name}</artifactId>\n${scope}    </dependency>\n`;
  return {
    settings: 'src/main/resources/', test: 'mvn -q test',
    files: [
      put('ShopApplication.java', `${at}ShopApplication.java`, 'Starts the application.', 'يشغّل التطبيق.'), put('Checkout.java', `${at}Checkout.java`, 'Ways to pay, starting a payment, and what a payment means.', 'طرق الدفع وبدء الدفعة وما تعنيه للطلب.'), put('Order.java', `${at}Order.java`, 'One order.', 'طلب واحد.'),
      put('Details.java', `${at}Details.java`, 'The customer, the addresses and the lines.', 'العميل والعناوين والبنود.'), put('Orders.java', `${at}Orders.java`, 'Every change of an order, with its conditions.', 'كل تغيير على الطلب مع شروطه.'), put('Jobs.java', `${at}Jobs.java`, 'Ships paid orders and settles open ones, every minute.', 'يشحن الطلبات المدفوعة ويحسم المفتوحة كل دقيقة.'),
      put('CheckoutController.java', `${at}CheckoutController.java`, 'The routes of the checkout.', 'مسارات صفحة الدفع.'), put('OwnPages.java', `${at}OwnPages.java`, 'Takes requests from the shop’s own pages only.', 'يقبل الطلبات من صفحات المتجر وحدها.'), put('StaffController.java', `${at}StaffController.java`, 'What the staff may see and do. Closed until you open it.', 'ما يحق لفريق المتجر رؤيته وفعله. مغلق حتى تفتحه.'),
      ...(flags.pages ? [put('WebsiteController.java', `${at}WebsiteController.java`, 'Serves the website’s one page.', 'يقدّم صفحة الموقع.')] : []),
      put('schema.sql', 'src/main/resources/schema.sql', 'The tables.', 'الجداول.'), put('application.properties', 'src/main/resources/application.properties', 'The settings, read from the environment.', 'الإعدادات من متغيرات البيئة.'),
      put('CheckoutTest.java', 'src/test/java/shop/CheckoutTest.java', 'Pay, decline, a lost answer, webhooks, refunds.', 'الدفع والرفض والرد الضائع والإشعارات والاسترداد.'),
      json('src/test/resources/checkout.json', { country: names.TEST_COUNTRY, methods: [{ id: 'card', includes: [] }], session: {} }, 'For the tests: the practice provider only has cards.', 'للاختبارات: مزوّد التدريب لديه البطاقات فقط.'),
      file('pom.xml', `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.5.8</version>
    <relativePath />
  </parent>
  <groupId>shop</groupId>
  <artifactId>${design.name}</artifactId>
  <version>0.1.0</version>
  <properties>
    <java.version>21</java.version>
  </properties>
  <dependencies>
    <dependency>
      <groupId>com.brdgpay.bridrail</groupId>
      <artifactId>bridrail</artifactId>
      <version>${SDK_VERSION}</version>
    </dependency>
${starter('jdbc')}${starter('web')}    <dependency>
      <groupId>com.h2database</groupId>
      <artifactId>h2</artifactId>
      <scope>runtime</scope>
    </dependency>
${starter('test', '      <scope>test</scope>\n')}  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-maven-plugin</artifactId>
      </plugin>
    </plugins>
  </build>
</project>
`, 'The build and what it needs.', 'البناء وما يحتاجه.'),
    ],
    install: flags.files ? [['mvn -q -f third_party/bridrail-java/pom.xml install', { en: 'the client of the gateway', ar: 'عميل البوابة' }]] : [],
    run: [['set -a; . ./.env; set +a; mvn spring-boot:run', { en: 'the application, in another', ar: 'والتطبيق في نافذة أخرى' }], ['set -a; . ./.env; set +a; PORT=0 mvn spring-boot:run -Dspring-boot.run.arguments=--demo-order=true', { en: 'prints the address of an order to pay; stop it with Ctrl+C', ar: 'يطبع عنوان طلب لتدفعه؛ أوقفه بـ Ctrl+C' }]],
    env: [{ name: 'DATABASE_URL', secret: true, optional: true, about: { en: 'Another database, as a JDBC address. Default an H2 file. H2 lets one process open it at a time.', ar: 'قاعدة بيانات أخرى بعنوان JDBC. القيمة الافتراضية ملف H2، ولا يفتحه إلا عملية واحدة في الوقت نفسه.' } }],
  };
}
