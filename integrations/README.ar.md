<div dir="rtl">

# <bdi dir="ltr">Bridrail</bdi> في البرامج التي تستخدمها

[<bdi dir="ltr">English</bdi>](README.md)

**تجريبي**: مبني ومُختبَر داخل البرنامج الحقيقي مع مزوّدي دفع للتدريب، ولم يُستخدم بعد في متجر يعمل. **خطوات**: شرح وكود جُرّبا بقدر ما يمكن دون حساب هناك. **مخطّط له**: لم يُبنَ بعد، ومعه السبب.

| | النوع | الحالة | كيف يتصل |
| --- | --- | --- | --- |
| [<bdi dir="ltr">WooCommerce</bdi>](./woocommerce) | المتاجر | تجريبي | إضافة ووردبريس: يظهر <bdi dir="ltr">Bridrail</bdi> بين طرق الدفع، ويتصل ببوابتك من الخادم. |
| [<bdi dir="ltr">OpenCart</bdi>](./opencart) | المتاجر | تجريبي | إضافة ترفعها من لوحة <bdi dir="ltr">OpenCart</bdi>، فتظهر طريقة دفع جديدة وتبويب للدفع في كل طلب. |
| [<bdi dir="ltr">Medusa</bdi>](./medusa) | المتاجر | تجريبي | مزوّد دفع لـ <bdi dir="ltr">Medusa</bdi> الإصدار الثاني. تعمل الحزمة داخل خادم <bdi dir="ltr">Medusa</bdi> نفسه، فلا تحتاج إلى بوابة. |
| [<bdi dir="ltr">Odoo</bdi>](./odoo) | أنظمة ERP | تجريبي | وحدة مزوّد دفع: يدفع عملاؤك الفواتير والطلبات وروابط الدفع في أودو عبر بوابتك. |
| [<bdi dir="ltr">ERPNext</bdi>](./erpnext) | أنظمة ERP | تجريبي | تطبيق <bdi dir="ltr">Frappe</bdi>: يقود طلب الدفع إلى صفحة الدفع الخاصة بك، وحين يُدفع يُنشأ سند قبض. |
| [<bdi dir="ltr">Postman</bdi>](./generic/postman) | الأتمتة | تجريبي | مجموعة طلبات مأخوذة من ملف <bdi dir="ltr">OpenAPI</bdi> للبوابة. استوردها واكتب العنوان والمفتاح ثم أرسل. |
| [<bdi dir="ltr">Any website</bdi>](./generic/embed) | أي صفحة | تجريبي | وسم واحد يضع صفحة الدفع الخاصة بك داخل أي موقع، في إطار يكبر معها. |
| [<bdi dir="ltr">Next.js</bdi>](../sdk/examples/nextjs) | أطر العمل | تجريبي | تعمل الحزمة داخل <bdi dir="ltr">route handlers</bdi> في مشروعك، ومسار واحد يخدم صفحة الدفع كلها. |
| [<bdi dir="ltr">NestJS</bdi>](../sdk/examples) | أطر العمل | تجريبي | تعمل الحزمة داخل <bdi dir="ltr">provider</bdi> في وحدتك، ويُركّب معالج الإشعارات قبل محلّل المحتوى. |
| [<bdi dir="ltr">FastAPI</bdi>](../sdk/clients/python) | أطر العمل | تجريبي | يتصل عميل <bdi dir="ltr">Python</bdi> بالبوابة، والتحقق من الإشعار اعتمادية واحدة في مسارك. |
| [<bdi dir="ltr">Shopify</bdi>](./generic/hosted) | المتاجر | خطوات | طريقة دفع يدوية توجّه العميل إلى صفحة الدفع الخاصة بك، ثم يعلّم خادمك الطلب مدفوعًا. |
| [<bdi dir="ltr">SAP S/4HANA</bdi>](./generic) | أنظمة ERP | خطوات | يرسل الوسيط كل قيد بصيغة <bdi dir="ltr">JSON</bdi> إلى منصة التكامل لديك، وهي ترحّله إلى <bdi dir="ltr">SAP</bdi>. |
| [<bdi dir="ltr">Oracle NetSuite</bdi>](./generic) | أنظمة ERP | خطوات | يرسل الوسيط كل قيد بصيغة <bdi dir="ltr">JSON</bdi> إلى برنامج من عندك، ينشئ سجلّ <bdi dir="ltr">journalentry</bdi> في <bdi dir="ltr">NetSuite</bdi>. |
| [<bdi dir="ltr">Microsoft Dynamics 365 Business Central</bdi>](./generic) | أنظمة ERP | خطوات | يرسل الوسيط كل قيد بصيغة <bdi dir="ltr">JSON</bdi> إلى مسار عمل من عندك، يكتب أسطره في دفتر اليومية. |
| [<bdi dir="ltr">Zoho Books</bdi>](./generic) | المحاسبة | خطوات | ينشئ الوسيط مسودة قيد في <bdi dir="ltr">Zoho Books</bdi> لكل دفعة واسترداد. |
| [<bdi dir="ltr">Xero</bdi>](./generic) | المحاسبة | خطوات | ينشئ الوسيط مسودة قيد يدوي في <bdi dir="ltr">Xero</bdi> لكل دفعة واسترداد. |
| [<bdi dir="ltr">QuickBooks Online</bdi>](./generic) | المحاسبة | خطوات | ينشئ الوسيط قيد يومية في <bdi dir="ltr">QuickBooks Online</bdi> لكل دفعة واسترداد. |
| [<bdi dir="ltr">Wafeq</bdi>](./generic) | المحاسبة | خطوات | يرسل الوسيط كل قيد بصيغة <bdi dir="ltr">JSON</bdi> إلى برنامج من عندك، ينشئ قيدًا يدويًا في وافِق. |
| [<bdi dir="ltr">Qoyod</bdi>](./generic) | المحاسبة | خطوات | يكتب الوسيط القيود بصيغة <bdi dir="ltr">CSV</bdi> أو <bdi dir="ltr">JSON</bdi>، ويدخلها محاسبك أو برنامج من عندك في قيود. |
| [<bdi dir="ltr">Daftra</bdi>](./generic) | المحاسبة | خطوات | يكتب الوسيط القيود بصيغة <bdi dir="ltr">CSV</bdi> أو <bdi dir="ltr">JSON</bdi>، ويدخلها محاسبك أو برنامج من عندك في دفترة. |
| [<bdi dir="ltr">n8n</bdi>](./generic/n8n) | الأتمتة | خطوات | استورد مسار عمل يتحقق من الإشعار ويسأل البوابة، ثم يمرّر ما دُفع فعلًا. |
| [<bdi dir="ltr">Zapier</bdi>](./generic) | الأتمتة | خطوات | دع الوسيط يتحقق من الإشعار أولًا، ثم يرسل إلى <bdi dir="ltr">Zapier</bdi> القيد جاهزًا. |
| [<bdi dir="ltr">Make</bdi>](./generic) | الأتمتة | خطوات | دع الوسيط يتحقق من الإشعار أولًا، ثم يرسل إلى السيناريو في <bdi dir="ltr">Make</bdi> القيد جاهزًا. |
| [<bdi dir="ltr">Mobile app, WebView</bdi>](./generic/embed) | أي صفحة | خطوات | صفحة الدفع داخل تطبيق <bdi dir="ltr">Expo</bdi> أو <bdi dir="ltr">React Native</bdi>، وصفحة المزوّد في متصفح الجهاز. |
| [<bdi dir="ltr">Laravel</bdi>](../sdk/clients/php) | أطر العمل | خطوات | يتصل عميل <bdi dir="ltr">PHP</bdi> بالبوابة، ومعه <bdi dir="ltr">service provider</bdi> ووسيط <bdi dir="ltr">middleware</bdi> للتحقق من الإشعارات. |
| [<bdi dir="ltr">Adobe Commerce, Magento</bdi>](https://developer.adobe.com/commerce/php/development/payments-integrations/payment-gateway) | المتاجر | مخطّط له | لم تُبنَ بعد. وحتى ذلك الحين تستطيع وحدة من عندك أن تستدعي البوابة بعميل <bdi dir="ltr">PHP</bdi> الجاهز. |
| [<bdi dir="ltr">PrestaShop</bdi>](https://devdocs.prestashop-project.org/9/modules/payment/) | المتاجر | مخطّط له | لم تُبنَ بعد. وحتى ذلك الحين تستطيع وحدة من عندك أن تستدعي البوابة بعميل <bdi dir="ltr">PHP</bdi> الجاهز. |
| [<bdi dir="ltr">Salla</bdi>](https://docs.salla.dev/payments/available-methods) | المتاجر | مخطّط له | لا يذكر توثيق سلة المنشور طريقة يضيف بها تطبيق خارجي وسيلة دفع إلى صفحة الدفع. |
| [<bdi dir="ltr">Zid</bdi>](https://docs.zid.sa/overview-2536861m0) | المتاجر | مخطّط له | تصف زد واجهة مخصّصة لشركات الدفع، ويحتاج استخدامها إلى اتفاق بين شركة الدفع وزد. |
| [<bdi dir="ltr">Wix</bdi>](https://dev.wix.com/docs/develop-websites/articles/code-tutorials/wix-pay/tutorial-payment-provider-service-plugin) | المتاجر | مخطّط له | تتيح <bdi dir="ltr">Wix</bdi> لموقعك أن تكتب فيه إضافة مزوّد دفع تستدعي بوابتك. |
| [<bdi dir="ltr">BigCommerce</bdi>](https://support.bigcommerce.com/articles/en_US/Knowledge/Available-Payment-Gateways) | المتاجر | مخطّط له | تقدّم <bdi dir="ltr">BigCommerce</bdi> قائمة ثابتة من بوابات الدفع، ومنها <bdi dir="ltr">Checkout.com</bdi> التي تذكر السعودية والإمارات ومصر والكويت. |
| [<bdi dir="ltr">Squarespace</bdi>](https://support.squarespace.com/hc/en-us/articles/205811248-Supported-countries-and-currencies-for-Squarespace-Commerce) | المتاجر | مخطّط له | تذكر <bdi dir="ltr">Squarespace</bdi> خدمات <bdi dir="ltr">Stripe</bdi> و<bdi dir="ltr">PayPal</bdi> وخدمتها الخاصة، ولا تذكر طريقة لربط مزوّد آخر. |
| [<bdi dir="ltr">ExpandCart</bdi>](https://weaccept.readme.io/docs/expandcart) | المتاجر | مخطّط له | يفعّل التاجر في <bdi dir="ltr">ExpandCart</bdi> مزوّد الدفع من قائمة جاهزة. ولم نجد واجهة منشورة لإضافة مزوّد جديد. |

## قواعد مال واحدة

يُقرأ المبلغ من الطلب على الخادم. ولكل محاولة مفتاحها، وتُكتب قبل أن يُسأل أحد. والجواب الضائع لا يقود أبدًا إلى دفعة ثانية. ويُتحقق من الإشعار على نصّه الأصلي ويُعالج مرة واحدة، وهو مجرد سبب لسؤال المزوّد. والدفع وجاهزية الشحن خطوة واحدة. ولكل استرداد سجلّه ومفتاحه. ولا يصل أي سر إلى المتصفح.

## المنصات المستضافة

بحثنا عن مدخل في 24 ديسمبر 2026. **<bdi dir="ltr">Shopify</bdi>**: يحتاج تطبيق الدفع إلى دعوة لبرنامج شركاء الدفع، وتقول <bdi dir="ltr">Shopify</bdi> إن التقديم متوقف حتى 1 مارس 2027. **<bdi dir="ltr">Wix</bdi>**: تتفق شركة الدفع معها، أو تكتب إضافة لموقعك أنت. **زد**: واجهة لشركات الدفع التي تقبلها زد. **سلة و<bdi dir="ltr">BigCommerce</bdi> و<bdi dir="ltr">Squarespace</bdi> و<bdi dir="ltr">ExpandCart</bdi>**: لم نجد طريقة منشورة لبوابة خارجية. أما **<bdi dir="ltr">Zammit</bdi>** فلم نجد له توثيقًا منشورًا.

## الاختبار

```sh
cd sdk && npm ci && npm run build && cd ../integrations && npm test
```

يشغّل <bdi dir="ltr">`testing/gateway.mjs`</bdi> البوابة الحقيقية مع مزوّدي تدريب، ويستطيع إضاعة الأجوبة عمدًا.

الأسماء ملك لأصحابها. و<bdi dir="ltr">Bridrail</bdi> غير تابع لأي منتج مذكور هنا، ولم يعتمده أي منها.

</div>
