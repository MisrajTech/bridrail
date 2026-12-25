<div dir="rtl">

# لأي نظام

[<bdi dir="ltr">English</bdi>](README.md) · الأدوات: **تجريبية** · الربط المحاسبي: **خطوات جاهزة**

برنامج المحاسبة أو نظام <bdi dir="ltr">ERP</bdi> لا يبيع، بل يريد أن يعرف ماذا حدث للمال. هذه المجموعة تخبره مرة واحدة، وبقيد متوازن.

```
provider → gateway → relay → your shop (the same signed bytes)
                          → your accounting system, or journal.csv
```

## الوسيط

يحتاج إلى <bdi dir="ltr">Node.js 22</bdi> فقط. انسخ <bdi dir="ltr">`relay.config.example.json`</bdi> إلى <bdi dir="ltr">`relay.config.json`</bdi>، واكتب أرقام حساباتك، واجعل <bdi dir="ltr">`WEBHOOK_FORWARD_URL`</bdi> في البوابة عنوان الوسيط:

```sh
BRIDRAIL_URL=http://127.0.0.1:8080 BRIDRAIL_KEY=… WEBHOOK_FORWARD_SECRET=… node generic/relay.mjs
```

يتحقق الوسيط من التوقيع على النص الأصلي، ويمرّره كما وصل إلى كل عنوان في <bdi dir="ltr">`forward`</bdi>، ثم يسأل البوابة عن الحقيقة ويكتب القيد. ويُحفظ ما سُلّم على القرص قبل أن تسمع البوابة أن العمل انتهى. وإذا رفضت جهة واحدة أعاد المزوّد الإرسال، ولم يُسأل من جديد غيرها.

| <bdi dir="ltr">`books`</bdi> | |
| --- | --- |
| <bdi dir="ltr">`json`</bdi> | القيد كما هو مع <bdi dir="ltr">`Idempotency-Key`</bdi>: لبرنامج وسيط من عندك، أو <bdi dir="ltr">SAP</bdi> أو <bdi dir="ltr">NetSuite</bdi> أو <bdi dir="ltr">Dynamics</bdi> أو وافِق أو <bdi dir="ltr">Make</bdi> أو <bdi dir="ltr">Zapier</bdi> |
| <bdi dir="ltr">`zohoBooks`</bdi> و<bdi dir="ltr">`xero`</bdi> | مسودة قيد |
| <bdi dir="ltr">`quickBooks`</bdi> | قيد يومية |
| <bdi dir="ltr">`"csv": "journal.csv"`</bdi> | للاستيراد اليدوي، مثل قيود ودفترة |

أُخذت صيغ <bdi dir="ltr">Zoho Books</bdi> و<bdi dir="ltr">Xero</bdi> و<bdi dir="ltr">QuickBooks Online</bdi> من مراجعها في 2026-12-24، ولم يُرسل أي منها إلى حساب حقيقي بعد.

## القيود

في <bdi dir="ltr">`journal.mjs`</bdi> أربع دوال: <bdi dir="ltr">`payment`</bdi> و<bdi dir="ltr">`refund`</bdi> و<bdi dir="ltr">`fee`</bdi> و<bdi dir="ltr">`settlement`</bdi>. ولا يذكر أي إشعار الرسوم ولا التحويلات البنكية، فاقرأ كشف مزوّدك واستدعِ الدالتين الأخيرتين. ومعرّف القيد لا يتغير، فيستطيع المستقبل رفض التكرار.

## البقية

| | |
| --- | --- |
| <bdi dir="ltr">`embed/`</bdi> | صفحة الدفع الخاصة بك داخل أي موقع بوسم واحد، وداخل تطبيق جوال. ولا توضع صفحة المزوّد في إطار أبدًا |
| <bdi dir="ltr">`n8n/`</bdi> | مسار عمل تستورده. كود التحقق فيه مُختبَر، ولم يُشغّل المسار كاملًا داخل <bdi dir="ltr">n8n</bdi> |
| <bdi dir="ltr">`postman/`</bdi> | مجموعة طلبات مأخوذة من <bdi dir="ltr">`openapi.json`</bdi> |
| <bdi dir="ltr">`hosted/`</bdi> | <bdi dir="ltr">Shopify</bdi>: يعلّم الطلب مدفوعًا، لطريقة دفع يدوية تقود إلى صفحتك |

## الاختبار
آخر تشغيل في 2026-12-24: نجحت 7 اختبارات، أحدها في متصفح <bdi dir="ltr">Chromium</bdi>.

## الترخيص
<bdi dir="ltr">Apache-2.0</bdi>.

</div>
