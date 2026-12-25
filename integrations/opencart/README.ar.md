<div dir="rtl">

# <bdi dir="ltr">Bridrail</bdi> لمتاجر <bdi dir="ltr">OpenCart 4.1</bdi>

[<bdi dir="ltr">English</bdi>](README.md) · الحالة: **تجريبي**

إضافة لـ <bdi dir="ltr">OpenCart</bdi> 4.1. يدفع العميل في صفحة مزوّد الدفع، ثم تتغيّر الدفعة والمخزون والحالة وسجلّ الطلب في خطوة واحدة في قاعدة البيانات.

## التثبيت

```sh
sh integrations/opencart/build.sh bridrail.ocmod.zip
```

1. ارفع الملف من <bdi dir="ltr">Extensions, Installer</bdi>، ثم ثبّت <bdi dir="ltr">Bridrail</bdi> من قسم المدفوعات واضبط إعداداته. تحتاج إلى <bdi dir="ltr">PHP</bdi> 8.2 مع <bdi dir="ltr">MySQL</bdi> أو <bdi dir="ltr">MariaDB</bdi>.
2. تستطيع إبقاء الأسرار خارج قاعدة البيانات: عرّف <bdi dir="ltr">`BRIDRAIL_URL`</bdi> و<bdi dir="ltr">`BRIDRAIL_KEY`</bdi> و<bdi dir="ltr">`BRIDRAIL_WEBHOOK_SECRET`</bdi> في ملفي <bdi dir="ltr">`config.php`</bdi>.
3. يجب أن تختلف «الحالة بعد الدفع» عن حالة الطلبات الجديدة. وللدينار والريال العُماني اجعل العملة بثلاث خانات عشرية.

## البوابة

تعمل بجوار متجرك وتحتفظ بمفاتيح مزوّد الدفع. في مجلد <bdi dir="ltr">`sdk`</bdi> نفّذ <bdi dir="ltr">`npm ci && npm run build`</bdi> مرة واحدة، ثم:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://shop.example/index.php?route=extension/bridrail/payment/bridrail.webhook"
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

في صفحة الطلب تبويب باسم <bdi dir="ltr">Bridrail</bdi> يعرض كل محاولة وكل استرداد، وفيه زر الاسترداد وزر سؤال المزوّد.

## حدود معروفة
لا تدعم الإضافة <bdi dir="ltr">OpenCart</bdi> 3 لأن بنيته مختلفة. ويسأل <bdi dir="ltr">cron</bdi> الخاص بالمتجر عن العمليات المعلّقة كل ساعة، وتعرض صفحة الإعدادات عنوانًا يستطيع خادمك استدعاءه أكثر من ذلك.

## الاختبار
آخر تشغيل في 2026-12-24 مع <bdi dir="ltr">OpenCart</bdi> 4.1.0.4، من رفع الإضافة حتى الاسترداد: نجح 45 فحصًا.

## الترخيص
<bdi dir="ltr">GPL-3.0-or-later</bdi> مثل <bdi dir="ltr">OpenCart</bdi>. والمجلدان <bdi dir="ltr">`system/library/client`</bdi> و<bdi dir="ltr">`system/library/shop`</bdi> برخصة <bdi dir="ltr">Apache-2.0</bdi>.

</div>
