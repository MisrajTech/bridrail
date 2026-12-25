// Go: the standard library, one database driver, and the gateway's client.
import { SDK_VERSION } from '../registry.ts';
import type { Stack } from './gateway.ts';
import { file, render, type Context } from './kit.ts';

export function go(context: Context): Stack {
  const { design, flags } = context;
  const names = { ...context.names, MODULE: design.name };
  const put = (template: string, path: string, en: string, ar: string) => file(path, render(`go/${template}`, flags, names), en, ar);
  const at = 'internal/shop/';
  return {
    settings: at, test: 'go test ./...',
    files: [
      put('main.go', 'main.go', 'Starts the server, and the jobs that run every minute.', 'يشغّل الخادم والمهام التي تعمل كل دقيقة.'), put('checkout.go', `${at}checkout.go`, 'Ways to pay, starting a payment, and what a payment means.', 'طرق الدفع وبدء الدفعة وما تعنيه للطلب.'),
      put('orders.go', `${at}orders.go`, 'The order table, and the conditions that keep it right.', 'جدول الطلبات والشروط التي تحفظ صحته.'), put('http.go', `${at}http.go`, 'The routes of the checkout and of the staff.', 'مسارات صفحة الدفع وفريق المتجر.'),
      put('jobs.go', `${at}jobs.go`, 'Ships paid orders and settles open ones.', 'يشحن الطلبات المدفوعة ويحسم المفتوحة.'), put('checkout_test.go', `${at}checkout_test.go`, 'Pay, decline, a lost answer, webhooks, refunds.', 'الدفع والرفض والرد الضائع والإشعارات والاسترداد.'),
      file('go.mod', `module ${design.name}\n\ngo 1.23.0\n\nrequire (\n\tmodernc.org/sqlite v1.40.0\n\trails.brdgpay.com/go v${SDK_VERSION}\n)\n${flags.files ? '\nreplace rails.brdgpay.com/go => ./third_party/bridrail-go\n' : ''}`, 'The module and what it needs.', 'الوحدة وما تحتاجه.'),
    ],
    install: [['go mod tidy', { en: 'the application’s modules', ar: 'وحدات التطبيق' }]],
    run: [['set -a; . ./.env; set +a; go run .', { en: 'the application, in another', ar: 'والتطبيق في نافذة أخرى' }], ['set -a; . ./.env; set +a; go run . -demo-order', { en: 'prints the address of an order to pay', ar: 'يطبع عنوان طلب لتدفعه' }]],
    env: [{ name: 'ADDRESS', secret: false, optional: true, about: { en: `Where the server listens. Default 127.0.0.1:${context.names.PORT}.`, ar: `عنوان استماع الخادم. القيمة الافتراضية 127.0.0.1:${context.names.PORT}.` } }, { name: 'DATABASE_PATH', secret: false, optional: true, about: { en: 'The file of the order table. Default shop.db.', ar: 'ملف جدول الطلبات. القيمة الافتراضية shop.db.' } }],
  };
}
