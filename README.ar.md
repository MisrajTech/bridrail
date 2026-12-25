<!-- translation of README.md sha256:7159c0135d4487241f66357989de99c0da887855951e3de5a8c1a3658000583f -->
<div dir="rtl" lang="ar">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/brand/logo/bridrail-by-brdgpay-white.svg">
    <img src="packages/brand/logo/bridrail-by-brdgpay.svg" alt="Bridrail by BrdgPay" height="38">
  </picture>
</p>

**الأساس المفتوح للمدفوعات في الشرق الأوسط.**

Bridrail حزمة تطوير (SDK) مفتوحة المصدر للمدفوعات، برخصة Apache-2.0، من BrdgPay، للمطوّرين الذين يبيعون في الشرق الأوسط. اربط تطبيقك مرة واحدة، واستقبل المدفوعات عبر 17 مزوّد دفع في 11 دولة، على خادمك أنت، وبحساباتك ومفاتيحك. مدى في الرياض، وكي نت في الكويت، وميزة في القاهرة: تكتب الاستدعاء نفسه.

- **أوسع مجموعة وصلات للشرق الأوسط وجدناها في حزمة TypeScript.** [بحثنا في GitHub وnpm](https://rails.brdgpay.com/ar/compare)، 24 ديسمبر 2026.
- **العربية هنا لغة أولى.** ثمانية قوالب لصفحة الدفع من اليمين إلى اليسار، وتوثيق بالعمق نفسه في اللغتين.
- **سبع لغات برمجة.** لغة TypeScript مباشرة، وPython وGo وRust وPHP وJava وRuby عبر خادم صغير تشغّله أنت.
- **لا يأتي معها شيء آخر.** صفر اعتماديات عند التشغيل، ولا خادم لنا بينك وبين مزوّدك.

نطوّر Bridrail في مسراج فنتك، وتنشره BrdgPay. جمعنا فيه خبرتنا من عدد من المشاريع، وفتحناه للجميع. [لماذا وُجد](https://rails.brdgpay.com/ar/about)

موقع Bridrail هو [rails.brdgpay.com](https://rails.brdgpay.com)، أما [brdgpay.com](https://brdgpay.com) فهو موقع BrdgPay التي تنشره.

[English](README.md)

![Status: 0.2.1, on npm](.github/assets/badge-status.svg) ![Connectors: 17, Experimental](.github/assets/badge-connectors.svg) ![Node.js: 20.19 or later](.github/assets/badge-node.svg) [![Licence: Apache-2.0](.github/assets/badge-licence.svg)](LICENSE)

> كتب الذكاء الاصطناعي هذا النص، وبقيت له عين مهندس لغته الأم العربية. إن وجدت جملة لا تقولها أنت، [فصحّحها](CONTRIBUTING.md).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/demo-still.ar.svg">
  <img src=".github/assets/demo.ar.svg" alt="محاكاة. يطلب تطبيقك عملية دفع واحدة. يرفض المزوّد A الاتصال، فلم يُنفَّذ شيء. ينتقل الموجّه إلى المزوّد B فينشئ العملية." width="100%">
</picture>

إذا تعطّل مزوّد، أخذ العملية المزوّد الذي يليه. فإذا تعذّر الوصول إلى المزوّد A لم يُخصم شيء، فيجرّب Bridrail المزوّد B. وإذا ضاع جواب A فربما خُصم المبلغ من العميل، فيتوقف ولا يجرّب أحدًا غيره. الصورة محاكاة، والملف [`docs/examples/failover.mjs`](docs/examples/failover.mjs) يشغّل الحالتين بالموجّه الحقيقي وأجوبة معدّة مسبقًا.

> **الحالة.** الإصدار 0.2.1 متاح على npm، ومكتبة Python متاحة على PyPI. كل وصلة تجتاز اختباراتها أمام أجوبة معدّة من التوثيق والحزم الرسمية ومكتبات مفتوحة المصدر، وما زال مكان أول عملية مسجّلة في بيئة اختبار شاغرًا: نفّذ واحدة بمفاتيح الاختبار الخاصة بك قبل أن تعتمد على أي وصلة، وقد تكون الأولى لك.

## التثبيت

يأتي Bridrail في حزمتين، `bridrail-fintech` و`bridrail-fintech-checkout`، دون أي اعتمادية عند التشغيل. وتحتاج إلى Node.js 20.19 أو أحدث.

نفّذ في مجلد مشروعك:

<div dir="ltr">

```sh
npm install bridrail-fintech
npx bridrail-fintech --version
```

</div>

يطبع الأمر الثاني <span dir="ltr">`0.2.1`</span>. اكتب الاسم الكامل بعد `npx`: للأمر بعد التثبيت اسم أقصر هو `bridrail`، وهذا الاسم على npm خارج مشروعنا. ولبناء صفحة الدفع بالمحادثة حزمة ثالثة هي [`bridrail-fintech-mcp`](packages/mcp/README.ar.md). وتشرح صفحة [التثبيت](packages/content/docs/ar/installation.mdx) ما يخص pnpm وYarn وحزمة صفحة الدفع.

## أول عملية دفع

احفظ هذا الكود باسم `first-payment.mjs`. المزوّد `mock` مدمج في الحزمة ويمثّل البنك والعميل معًا، فلا تحتاج إلى حساب ولا إلى شبكة ولا إلى مال.

<div dir="ltr">

```js file=first-payment.mjs run
import { Payments, isPaid } from 'bridrail-fintech';

const payments = new Payments({ provider: 'mock' });
const order = { reference: 'order-1001', amount: 15000, currency: 'SAR' }; // SAR 150.00

const created = await payments.create({
  ...order, returnUrl: 'https://shop.example/return', idempotencyKey: order.reference,
});
console.log(created.status, created.nextAction.type); // send the customer to nextAction.url

const current = await payments.retrieve(created.id); // ask the provider, do not trust the return
console.log(current.status, isPaid(current, order)); // fulfil only when this is true
```

</div>

ناتج الأمر <span dir="ltr">`node first-payment.mjs`</span>:

<div dir="ltr">

```text
requires_action redirect
succeeded true
```

</div>

في الكود أربع خطوات: أنشئ العملية، ثم أرسل العميل إلى `nextAction.url`، ثم اسأل المزوّد بـ `retrieve` لأن رجوع العميل لا يثبت شيئًا، ثم سلّم الطلب إذا كانت `isPaid` صحيحة.

ولتجربة بيئة الاختبار (sandbox) عند مزوّد، احذف اسمه من الكود واكتب <span dir="ltr">`new Payments()`</span>، ثم اضبط متغيرات البيئة:

<div dir="ltr">

```sh
export PAYMENT_PROVIDER=moyasar
export MOYASAR_SECRET_KEY=sk_test_...
npx bridrail-fintech doctor
npx bridrail-fintech simulate --amount 15000 --currency SAR --reference order-1001
```

</div>

يتأكد `doctor` من أن المفاتيح موجودة وصحيحة الشكل، ويعرض `simulate` الطلب الذي سيُرسل. كلاهما لا يتصل بمزوّد. وتكمل معك صفحة [البدء السريع](packages/content/docs/ar/quickstart.mdx) من هنا.

## المزوّدون

سبعة عشر مزوّدًا في إحدى عشرة دولة، وحالتها كلها **تجريبي** (Experimental).

| المزوّد | الحالة | الدول | كيف يدفع العميل | الاسترداد |
| --- | --- | --- | --- | --- |
| Moyasar | تجريبي | SA | في صفحة المزوّد | كامل وجزئي |
| Tap Payments | تجريبي | SA AE KW BH QA OM JO EG | في صفحة المزوّد | كامل وجزئي |
| PayTabs | تجريبي | SA AE EG OM JO KW IQ MA QA | في صفحة المزوّد | كامل وجزئي |
| HyperPay | تجريبي | SA AE JO EG BH KW QA OM | نموذج داخل صفحتك | كامل وجزئي |
| MyFatoorah | تجريبي | KW BH JO OM AE SA QA EG | في صفحة المزوّد | كامل وجزئي |
| Paymob | تجريبي | EG SA AE | في صفحة المزوّد | كامل وجزئي |
| Checkout.com | تجريبي | AE SA KW BH QA OM JO EG | في صفحة المزوّد | كامل وجزئي |
| iyzico | تجريبي | TR | في صفحة المزوّد | كامل وجزئي |
| Thawani Pay | تجريبي | OM | في صفحة المزوّد | كامل فقط |
| Amazon Payment Services (PayFort) | تجريبي | AE SA EG JO KW QA OM BH | في صفحة المزوّد، بإرسال نموذج | كامل وجزئي |
| noon payments | تجريبي | AE SA EG | في صفحة المزوّد | كامل وجزئي |
| Tabby (pay in 4) | تجريبي | SA AE KW | في صفحة المزوّد | كامل وجزئي |
| Tamara | تجريبي | SA AE KW BH OM | في صفحة المزوّد | كامل وجزئي |
| ClickPay | تجريبي | SA | في صفحة المزوّد | كامل وجزئي |
| Al Rajhi Bank (neoleap) | تجريبي | SA | في صفحة المزوّد | كامل فقط |
| Geidea | تجريبي | SA EG AE | في صفحة المزوّد | كامل وجزئي |
| Paylink | تجريبي | SA | في صفحة المزوّد | من لوحة تحكم المزوّد فقط |

رموز الدول بمعيار ISO كما تذكرها الوصلات. ولمعرفة العملات وطرق الدفع والحدود المعروفة لمزوّد: <span dir="ltr">`npx bridrail-fintech providers tap`</span>.

**مخطّط له** (Planned): Network International وTelr وFawry وSkipCash وSADAD Qatar وZainCash وQi وFirst Iraqi Bank وFastPay وPayTR وHesabe.

بنكك غير موجود؟ [ملف واحد واختبار واحد](packages/content/guides/ar/write-a-connector.mdx) يضيفانه. ولا علاقة بين Bridrail وأي شركة مذكورة هنا، ولم تعتمده أي منها.

## كيف بُني

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/architecture-dark.ar.svg">
  <img src=".github/assets/architecture-light.ar.svg" alt="يستدعي الكود عندك Payments مباشرة. وتمر REST وMCP وسطر الأوامر بالمحرك الذي يفحص الإذن والحدود والموافقة ويكتب سجلّ التدقيق. ثم يستخدم Payments واحدة من 17 وصلة، بحسابك لدى ذلك المزوّد." width="100%">
</picture>

- **`Payments`** يفحص الطلب، ويحفظ مفتاح منع التكرار، ويعيد المحاولة، ويختار المزوّد، ويحوّل إلى غيره عند العطل.
- **الوصلة** ملف واحد لمزوّد واحد. تحوّل الطلب المشترك إلى طلب المزوّد، وتعيد جوابه بالشكل المشترك.
- **المحرك** اختياري. يخدم اللغات الأخرى عبر REST، ووكلاء الذكاء الاصطناعي عبر MCP، بحدود وسجلّ تدقيق.
- **صفحة الدفع** حزمة منفصلة واختيارية، فيها مكوّنات للويب ولـ React بالعربية والإنجليزية، والعربية فيها لغة أصلية. وحالتها: تجريبية.

لا يوجد في هذا الرسم خادم لنا. ينتقل المال من العميل إلى المزوّد ثم إليك، ولا يحتفظ Bridrail بمال ولا بأرقام بطاقات ولا بدفتر حسابات. [البنية](packages/content/docs/ar/architecture.mdx)

## سلامة المال

ست قواعد، وبقية التوثيق شرح لها.

1. **المبلغ عدد صحيح بأصغر وحدة في العملة.** الرقم <span dir="ltr">`15000`</span> يعني 150.00 ريالًا سعوديًا، ويعني 15.000 دينارًا كويتيًا.
2. **أعطِ كل تغيير مفتاح منع التكرار `idempotencyKey`.** يعيش المفتاح 24 ساعة. والمخزن الافتراضي هو الذاكرة، وينسى عند إعادة التشغيل. استخدم [مخزنًا دائمًا](packages/content/docs/ar/idempotency.mdx) قبل الإنتاج.
3. **بعد `ambiguous_outcome` اعرف ما حدث أولًا.** لا تعِد المحاولة، ولا تنتقل إلى مزوّد آخر. [السبب](packages/content/docs/ar/unknown-outcomes.mdx)
4. **تحقق من إشعار webhook على البايتات كما وصلت،** قبل أن يحلّل أي شيء محتواها. [إشعارات webhook](packages/content/docs/ar/webhooks.mdx)
5. **لا تسلّم الطلب إلا إذا كانت <span dir="ltr">`isPaid(payment, order)`</span> صحيحة** ولم تكن قد رددت مبلغه.
6. **أبقِ المفاتيح السرية على الخادم.**

وثلاث عادات تحفظ ذلك:

- **اجعل شخصًا يوافق على كل استرداد يطلبه مساعد ذكي.** لا يستطيع أبدًا أن يردّ أكثر مما دُفع، لكنه قد يردّ المبلغ إلى عميل خطأ. [الدفع عبر مساعد ذكي](packages/content/docs/ar/agents.mdx)
- **سجّل كل استرداد مع الطلب عندك.** فالذي ينفّذه أحد من لوحة تحكم المزوّد قد لا يُعرف هنا. [الاسترداد](packages/content/docs/ar/refunds.mdx)
- **لا تكتب <span dir="ltr">`--yes`</span> في الأوامر المحفوظة،** ليُسأل شخص قبل أن ينتقل مال حقيقي. [الانتقال إلى الإنتاج](packages/content/docs/ar/going-live.mdx)

صُمّم Bridrail لتبقى أرقام البطاقات بعيدة عن خادمك. أما التوافق مع PCI DSS ومع متطلبات الجهات التنظيمية فيبقى عليك، كما هو مع أي حزمة. [ما يبقى عليك](packages/content/docs/ar/security.mdx)

## مع مساعد ذكي

هناك طريقتان، ولا علاقة بينهما. **مساعد برمجي** يبني لك صفحة الدفع وأنت تصفها له. و**مساعد في متجرك** يستقبل المدفوعات من عملائك، بالحد الذي تضعه أنت.

**لتبني مع Codex أو Cursor أو أي مساعد برمجي آخر**، اربط خادم MCP الخاص بـ Bridrail. يعطي المساعد التوثيق وقائمة المزوّدين وكودًا مُختبرًا وعمليات دفع محاكاة. لا يستطيع نقل المال، ولا الاتصال بمزوّد، ولا يقبل أي مفتاح. يعمل من هذا المستودع، ويحتاج إلى Node.js 22.18 أو أحدث وإلى pnpm:

<div dir="ltr">

```sh
pnpm install
pnpm --dir packages/mcp build
```

</div>

ثم أضف هذا إلى إعدادات MCP في مساعدك. تقرأ برامج كثيرة هذه الصيغة:

<div dir="ltr">

```json
{ "mcpServers": { "bridrail": { "command": "node", "args": ["/path/to/bridrail/packages/mcp/dist/stdio.js"] } } }
```

</div>

[الإعداد في Cursor وVS Code وCodex وGemini CLI](packages/mcp/README.md)

**المهارات (skills)** تعلّم وكيل البرمجة كيف يربط المدفوعات وكيف يفحص عمله. انسخ المهارة التي تحتاج إليها إلى المجلد الذي يقرأ منه وكيلك المهارات، مثل `.agents/skills/`:

<div dir="ltr">

```sh
mkdir -p .agents/skills
cp -r /path/to/bridrail/skills/bridrail-integrate .agents/skills/
```

</div>

المهارات [ست](skills/README.md): الربط، وصفحة الدفع، وإشعارات webhook، وإضافة مزوّد، وتتبّع الأخطاء، والانتقال إلى الإنتاج.

**ولتدع مساعدًا يستقبل المدفوعات**، شغّل البوابة التي في الحزمة نفسها، وضع حدًا، وسمِّ شخصًا يوافق على المبالغ الأكبر. اقرأ [الدفع عبر مساعد ذكي](packages/content/docs/ar/agents.mdx) أولًا.

## ما في هذا المستودع

| المسار | ما هو |
| --- | --- |
| <span dir="ltr">[`sdk/`](sdk)</span> | الكود المصدري للحزمة ولصفحة الدفع |
| <span dir="ltr">[`vendor/`](vendor)</span> | حزم npm الثلاث في ملفات مطابقة بايتًا ببايت للإصدار 0.2.1 على npm |
| <span dir="ltr">[`integrations/`](integrations)</span> | الربط مع المتاجر وبرامج العمل |
| <span dir="ltr">[`packages/builder/`](packages/builder)</span> | مولّد الكود الذي يعمل به الاستوديو |
| <span dir="ltr">[`packages/content/`](packages/content/README.md)</span> | التوثيق والأدلة بالعربية والإنجليزية |
| <span dir="ltr">[`packages/mcp/`](packages/mcp/README.md)</span> | خادم MCP |
| <span dir="ltr">[`skills/`](skills/README.md)</span> | مهارات لوكلاء البرمجة |
| <span dir="ltr">[`packages/brand/`](packages/brand/README.md)</span> | الشعار وقواعده |

تقود الروابط هنا إلى ملفات، فتعمل أيضًا في نسخة على جهازك.

## ساهم

أكثر مساهمة نحتاج إليها **تجربة في بيئة اختبار**: بحساب اختبار عند مزوّد واحد ونحو عشر دقائق تعطي وصلةً أول دليل مسجّل لها. وتستطيع أيضًا أن تصحّح خطأ كتابيًا، أو تحسّن دليلًا، أو تراجع النص العربي، أو تكتب وصلة. في [CONTRIBUTING.md](CONTRIBUTING.md) طريق كل واحدة منها. وفي [قائمة المهام الأولى](docs/good-first-issues.md) مهام صغيرة تصلح للبداية.

## المساعدة والأمان

- **سؤال أو عطل:** تبيّن صفحة [SUPPORT.md](SUPPORT.md) القناة المناسبة.
- **ثغرة أمنية:** أبلغ عنها على انفراد، ولا تكتبها في بلاغ عام. [SECURITY.md](SECURITY.md)
- **عملية دفع عالقة:** اسأل المزوّد. لا يرى Bridrail أيًا من عملياتك.

## الرخصة والأسماء

الكود مرخّص برخصة [Apache-2.0](LICENSE)، ولك أن تستخدمه في منتجات تجارية. ولا تمنح الرخصة حقًا في الاسم أو الشعار: انظر [TRADEMARK.md](TRADEMARK.md). ولا ندّعي أن الاسم مسجّل.

أسماء مزوّدي الدفع وشبكات البطاقات ملك لأصحابها. تظهر هنا فقط لتبيّن أي الوصلات موجودة.

</div>
