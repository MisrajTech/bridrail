<div dir="rtl">

# <bdi dir="ltr">Bridrail</bdi> لمتاجر <bdi dir="ltr">WooCommerce</bdi>

[<bdi dir="ltr">English</bdi>](README.md) · الحالة: **تجريبي**

إضافة ووردبريس. يدفع عملاؤك في صفحة مزوّد الدفع، سواء استخدم متجرك صفحة الدفع التقليدية أو صفحة <bdi dir="ltr">Blocks</bdi>، وينتقل الطلب إلى «قيد التنفيذ» حين يؤكد المزوّد المبلغ.

## التثبيت

1. اضغط المجلد <bdi dir="ltr">`bridrail-for-woocommerce`</bdi> في ملف <bdi dir="ltr">zip</bdi> وارفعه من صفحة الإضافات، أو انسخه إلى <bdi dir="ltr">`wp-content/plugins`</bdi>. تحتاج إلى <bdi dir="ltr">WordPress</bdi> 6.5 و<bdi dir="ltr">WooCommerce</bdi> 9 و<bdi dir="ltr">PHP</bdi> 8.2 مع <bdi dir="ltr">MySQL</bdi> أو <bdi dir="ltr">MariaDB</bdi>.
2. ضع الأسرار في <bdi dir="ltr">`wp-config.php`</bdi>. وتقبلها صفحة الإعدادات أيضًا، لكنها تُحفظ حينها في قاعدة البيانات:

```php
define( 'BRIDRAIL_URL', 'http://127.0.0.1:8080' );
define( 'BRIDRAIL_KEY', '…' );
define( 'BRIDRAIL_WEBHOOK_SECRET', '…' );
```

3. فعّل طريقة الدفع من إعدادات ووكومرس، في قسم المدفوعات. وللدينار والريال العُماني اضبط المتجر على ثلاث خانات عشرية.

## البوابة

تعمل بجوار متجرك وتحتفظ بمفاتيح مزوّد الدفع. في مجلد <bdi dir="ltr">`sdk`</bdi> نفّذ <bdi dir="ltr">`npm ci && npm run build`</bdi> مرة واحدة، ثم:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://shop.example/?wc-api=bridrail_webhook"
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

يظهر في كل طلب إجراءان: «اسأل المزوّد الآن»، وللطلب المعلّق «راجعت لوحة المزوّد، ولم ينتقل أي مبلغ». ولإرسال التنبيهات إلى فريقك استخدم الخطّاف <bdi dir="ltr">`bridrail_attention`</bdi>.

## حدود معروفة
لا تشمل الإضافة الاشتراكات ولا البطاقات المحفوظة. وإزالتها تُبقي جدوليها، لأنهما يبيّنان أين ذهب المال.

## الاختبار
آخر تشغيل في 2026-12-24 مع <bdi dir="ltr">WordPress</bdi> 7.2 و<bdi dir="ltr">WooCommerce</bdi> 11.4.0 من ملفات المصدر، وعلى نظامي تخزين الطلبات: نجح 73 فحصًا. الأمر في النسخة الإنجليزية.

## الترخيص
الإضافة برخصة <bdi dir="ltr">GPL-3.0-or-later</bdi>. ومجلد <bdi dir="ltr">`lib/`</bdi> هو عميل <bdi dir="ltr">Bridrail</bdi> وقواعد المال المشتركة برخصة <bdi dir="ltr">Apache-2.0</bdi>.

</div>
