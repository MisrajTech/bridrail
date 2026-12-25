<div dir="rtl">

# مزوّد الدفع <bdi dir="ltr">Bridrail</bdi> لـ <bdi dir="ltr">Odoo 20</bdi>

[<bdi dir="ltr">English</bdi>](README.md) · الحالة: **تجريبي**

وحدة لأودو. يدفع عملاؤك الفواتير والطلبات وروابط الدفع في صفحة مزوّد الدفع، وتُسجَّل الدفعات والتحصيل والاسترداد معاملاتٍ في أودو نفسه.

## التثبيت

```sh
./odoo-bin -d your-database --addons-path addons,/path/to/integrations/odoo -i payment_bridrail
```

افتح <bdi dir="ltr">Bridrail</bdi> بين مزوّدي الدفع، واكتب عنوان البوابة ومفتاحها وسر الإشعارات، ثم اضغط «تحقق من البوابة». تقود وسيلة <bdi dir="ltr">Card</bdi> إلى صفحة المزوّد كاملة، وتقود الوسائل الأخرى مباشرة إلى طريقة دفع واحدة، ففعّل منها ما يقدّمه مزوّدك.

## البوابة

تعمل بجوار أودو وتحتفظ بمفاتيح مزوّد الدفع. في مجلد <bdi dir="ltr">`sdk`</bdi> نفّذ <bdi dir="ltr">`npm ci && npm run build`</bdi> مرة واحدة، ثم:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://odoo.example/payment/bridrail/webhook"
node dist/cli.js serve --port 8080
```

مع <bdi dir="ltr">`PAYMENT_PROVIDER=mock`</bdi> لا تحتاج إلى حساب ولا ينتقل أي مال. ولا يلزم أن يكون عامًّا من البوابة إلا المسار <bdi dir="ltr">`/v1/webhooks/<provider>`</bdi>.

## ماذا يحدث حين يتعطل شيء

| | |
| --- | --- |
| ضاع جواب عملية الدفع | يُرسل الطلب نفسه بالمفتاح نفسه خلال 23 ساعة، فتعيد البوابة النتيجة الأولى |
| لم يجب المزوّد | تبقى العملية معلّقة، ولا يبدأ شيء جديد حتى يحسمها إشعار، أو يؤكد شخص أنه راجع لوحة المزوّد |
| دفع العميل مبلغًا مختلفًا أو دفع مرتين | لا يُشحن الطلب بناءً على ذلك، ويصلك تنبيه |
| ضاع جواب الاسترداد | لا يُعاد أي مبلغ آخر حتى يتأكد الأول، والتكرار يحمل المفتاح نفسه |

كل عشر دقائق تسأل مهمة مجدولة عن العمليات المعلّقة. وإذا نُفّذ استرداد من لوحة المزوّد ووصل إشعاره، سُجّل في أودو.

## حدود معروفة
لإصدار <bdi dir="ltr">Odoo</bdi> 20 فقط، فمحرّك الدفع فيه يختلف عن <bdi dir="ltr">Odoo</bdi> 19. ولا تشمل الوحدة البطاقات المحفوظة. وإذا دفع العميل معاملتين لطلب واحد فقد دفع مرتين، ويسجّلهما أودو كلتيهما.

## الاختبار
آخر تشغيل في 2026-12-24 مع <bdi dir="ltr">Odoo</bdi> 20.0 ومعه المبيعات والمحاسبة: نجح 20 اختبارًا.

## الترخيص
<bdi dir="ltr">LGPL-3</bdi> مثل وحدات الدفع في أودو. ومجلد <bdi dir="ltr">`lib/bridrail`</bdi> برخصة <bdi dir="ltr">Apache-2.0</bdi>.

</div>
