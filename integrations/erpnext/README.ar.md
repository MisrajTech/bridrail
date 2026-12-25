<div dir="rtl">

# مدفوعات <bdi dir="ltr">Bridrail</bdi> لنظام <bdi dir="ltr">ERPNext</bdi>

[<bdi dir="ltr">English</bdi>](README.md) · الحالة: **تجريبي**

تطبيق <bdi dir="ltr">Frappe</bdi>. يقود الرابط في طلب الدفع إلى صفحة في موقعك، ومنها إلى مزوّد الدفع. وحين يُدفع الطلب يُنشأ سند القبض في خطوة واحدة في قاعدة البيانات.

## التثبيت

```sh
bench get-app /path/to/integrations/erpnext
bench --site your-site install-app bridrail_payments
```

1. تحتاج إلى <bdi dir="ltr">ERPNext</bdi> 15 وتطبيق <bdi dir="ltr">Payments</bdi>. افتح <bdi dir="ltr">Bridrail Settings</bdi> واكتب عنوان البوابة ومفتاحها وسر الإشعارات.
2. أنشئ <bdi dir="ltr">Payment Gateway Account</bdi> للبوابة <bdi dir="ltr">Bridrail</bdi>. والأفضل أن يكون حسابها وسيطًا: ما يدين لك به المزوّد حتى يحوّله إلى بنكك.
3. أنشئ طلب الدفع من الفاتورة أو أمر البيع كالمعتاد.

## البوابة

تعمل بجوار موقعك وتحتفظ بمفاتيح مزوّد الدفع. في مجلد <bdi dir="ltr">`sdk`</bdi> نفّذ <bdi dir="ltr">`npm ci && npm run build`</bdi> مرة واحدة، ثم:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://erp.example/api/method/bridrail_payments.api.webhook"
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

تعرض قائمة <bdi dir="ltr">Bridrail Payment</bdi> كل محاولة وكل استرداد، وفيها زر الاسترداد وزر سؤال المزوّد. ويجهّز الاسترداد مسودة قيد يربطها محاسبك بإشعار دائن. ويضع تقرير <bdi dir="ltr">Bridrail Reconciliation</bdi> سجلاتك وما عند المزوّد وما في الدفاتر جنبًا إلى جنب.

يأتي المبلغ دائمًا من المستند، لا من الرابط. ولبيع شيء آخر غير طلب الدفع، حدّد له دالة في الخطّاف <bdi dir="ltr">`bridrail_amount`</bdi>.

## حدود معروفة
جُرّب التطبيق على الإصدار 15. أما الإصدار 16 فيحتاج إلى <bdi dir="ltr">Python 3.14</bdi>، وراجعنا كوده قراءةً فقط. ولا تُسجَّل الرسوم والتحويلات البنكية هنا، انظر [<bdi dir="ltr">`generic`</bdi>](../generic/README.ar.md).

## الاختبار
آخر تشغيل في 2026-12-24 مع <bdi dir="ltr">ERPNext</bdi> 15.129.3: نجح 26 فحصًا.

## الترخيص
<bdi dir="ltr">GPL-3.0-or-later</bdi> مثل <bdi dir="ltr">ERPNext</bdi>. ومجلد <bdi dir="ltr">`lib/bridrail`</bdi> برخصة <bdi dir="ltr">Apache-2.0</bdi>.

</div>
