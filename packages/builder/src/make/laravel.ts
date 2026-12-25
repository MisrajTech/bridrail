// Laravel: files for an application that exists already, or was just created.
import { SDK_VERSION } from '../registry.ts';
import type { Stack } from './gateway.ts';
import { file, render, type Context } from './kit.ts';

export function laravel(context: Context): Stack {
  const { flags, names } = context;
  const put = (template: string, path: string, en: string, ar: string) => file(path, render(`laravel/${template}.php`, flags, names), en, ar);
  const at = 'app/Checkout/';
  return {
    settings: 'config/', test: 'php artisan test --filter=CheckoutTest',
    files: [
      put('CheckoutServiceProvider', `${at}CheckoutServiceProvider.php`, 'Puts the checkout together. Add it to bootstrap/providers.php.', 'يجمع أجزاء صفحة الدفع. أضفه إلى bootstrap/providers.php.'), put('Checkout', `${at}Checkout.php`, 'Ways to pay, starting a payment, and what a payment means.', 'طرق الدفع وبدء الدفعة وما تعنيه للطلب.'),
      put('Order', `${at}Order.php`, 'One order.', 'طلب واحد.'), put('Orders', `${at}Orders.php`, 'Every change of an order, with its conditions.', 'كل تغيير على الطلب مع شروطه.'),
      put('CheckoutController', 'app/Http/Controllers/CheckoutController.php', 'The routes of the checkout.', 'مسارات صفحة الدفع.'), put('StaffController', 'app/Http/Controllers/StaffController.php', 'What the staff may see and do. Closed until you open it.', 'ما يحق لفريق المتجر رؤيته وفعله. مغلق حتى تفتحه.'),
      put('RunJobs', 'app/Console/Commands/RunJobs.php', 'Ships paid orders and settles open ones.', 'يشحن الطلبات المدفوعة ويحسم المفتوحة.'), put('DemoOrder', 'app/Console/Commands/DemoOrder.php', 'Makes an order to try with.', 'ينشئ طلبًا للتجربة.'),
      put('config', 'config/checkout.php', 'The settings, read from the environment.', 'الإعدادات من متغيرات البيئة.'), put('routes', 'routes/checkout.php', 'Which address leads where.', 'أي عنوان يقود إلى أين.'),
      put('migration', 'database/migrations/2026_01_01_000000_create_checkout_tables.php', 'Creates the tables.', 'ينشئ الجداول.'), put('CheckoutTest', 'tests/Feature/CheckoutTest.php', 'Pay, decline, a lost answer, webhooks, refunds.', 'الدفع والرفض والرد الضائع والإشعارات والاسترداد.'),
    ],
    install: [
      ...(flags.files ? [['composer config repositories.bridrail path ./third_party/bridrail-php', { en: 'where the client is', ar: 'مكان العميل' }] as Stack['install'][number]] : []),
      [flags.files ? 'composer require bridrail/client:@dev' : `composer require bridrail/client:^${SDK_VERSION}`, { en: 'the client of the gateway', ar: 'عميل البوابة' }],
    ],
    run: [
      ['php artisan migrate && php artisan serve', { en: 'the application, in another', ar: 'والتطبيق في نافذة أخرى' }], ['php artisan schedule:work', { en: 'ships and settles, every minute', ar: 'يشحن ويحسم كل دقيقة' }], ['php artisan checkout:demo-order', { en: 'prints the address of an order to pay', ar: 'يطبع عنوان طلب لتدفعه' }],
    ],
    note: { en: 'These files go into a Laravel application (11 or later). Add `App\\Checkout\\CheckoutServiceProvider::class` to `bootstrap/providers.php`, and the lines of `.env.example` to your own `.env`.', ar: 'توضع هذه الملفات داخل تطبيق Laravel ‏(11 أو أحدث). أضف `App\\Checkout\\CheckoutServiceProvider::class` إلى `bootstrap/providers.php`، وأضف أسطر `.env.example` إلى ملف `.env` لديك.' },
  };
}
