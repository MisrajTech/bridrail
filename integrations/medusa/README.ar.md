<div dir="rtl">

# <bdi dir="ltr">Bridrail</bdi> لـ <bdi dir="ltr">Medusa v2</bdi>

[<bdi dir="ltr">English</bdi>](README.md) · الحالة: **تجريبي**

مزوّد دفع لوحدة الدفع في <bdi dir="ltr">Medusa</bdi>. تعمل الحزمة داخل خادمك نفسه، فلا بوابة تشغّلها.

## التثبيت

تُثبّت هذه الإضافة من ملف. نفّذ في هذا المجلد <bdi dir="ltr">`npm install && npm run build && npm pack`</bdi>، ثم ثبّت الملف في مشروعك، ومعه <bdi dir="ltr">`bridrail-fintech`</bdi> من <bdi dir="ltr">npm</bdi>.

```ts
// medusa-config.ts
modules: [
  { resolve: '@medusajs/medusa/payment', options: { providers: [
    { resolve: 'medusa-payment-bridrail', id: 'bridrail', options: { returnUrl: 'https://shop.example/checkout/return' } },
  ] } },
]
```

تأتي مفاتيح المزوّد من متغيرات البيئة، مثل <bdi dir="ltr">`MOYASAR_SECRET_KEY`</bdi>. وفي الإنتاج اضبط <bdi dir="ltr">`payments: { store: … }`</bdi> على مخزن دائم كما يشرح توثيق الحزمة. واكتب <bdi dir="ltr">`https://your-medusa/hooks/payment/bridrail_bridrail`</bdi> عنوانًا للإشعارات في لوحة المزوّد، أو اضبط <bdi dir="ltr">`backendUrl`</bdi> للمزوّد الذي يأخذ العنوان مع كل دفعة.

في واجهة المتجر وجّه العميل إلى <bdi dir="ltr">`session.data.next`</bdi>، وأكمل السلة في الصفحة التي يقود إليها <bdi dir="ltr">`returnUrl`</bdi>.

## ماذا يحدث حين يتعطل شيء

| | |
| --- | --- |
| ضاع جواب عملية الدفع | يُرسل الطلب نفسه بالمفتاح نفسه خلال 23 ساعة، فتعيد البوابة النتيجة الأولى |
| لم يجب المزوّد | تبقى العملية معلّقة، ولا يبدأ شيء جديد حتى يحسمها إشعار، أو يؤكد شخص أنه راجع لوحة المزوّد |
| دفع العميل مبلغًا مختلفًا أو دفع مرتين | لا يُشحن الطلب بناءً على ذلك، ويصلك تنبيه |
| ضاع جواب الاسترداد | لا يُعاد أي مبلغ آخر حتى يتأكد الأول، والتكرار يحمل المفتاح نفسه |

## حدود معروفة
إذا ضبطت أكثر من مزوّد فحدّد واحدًا في الخيار <bdi dir="ltr">`provider`</bdi>، وأضف الوحدة مرة لكل مزوّد. وتضع <bdi dir="ltr">Paymob</bdi> توقيعها في عنوان الإشعار، ولا تمرّره <bdi dir="ltr">Medusa</bdi>، فلا يمكن التحقق من إشعاراتها هنا.

## الاختبار
آخر تشغيل في 2026-12-24 داخل وحدة الدفع الأصلية في <bdi dir="ltr">Medusa</bdi> 2.25.3: نجحت 7 اختبارات. ولم يُشغّل متجر كامل بواجهته.

## الترخيص
<bdi dir="ltr">Apache-2.0</bdi>.

</div>
