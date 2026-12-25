// Rails: files for an application that exists already, or was just created.
import { SDK_VERSION } from '../registry.ts';
import type { Stack } from './gateway.ts';
import { file, render, type Context } from './kit.ts';

export function rails(context: Context): Stack {
  const { flags, names } = context;
  const put = (template: string, path: string, en: string, ar: string) => file(path, render(`rails/${template}`, flags, names), en, ar);
  return {
    settings: 'config/', test: 'bin/rails test test/integration/checkout_test.rb',
    files: [
      put('order.rb', 'app/models/order.rb', 'The order, and every change of it with its conditions.', 'الطلب وكل تغيير عليه مع شروطه.'),
      file('app/models/order_refund.rb', '# frozen_string_literal: true\n\nclass OrderRefund < ApplicationRecord\n  belongs_to :order\nend\n', 'Money that goes back.', 'المبالغ المستردة.'),
      file('app/models/payment_review.rb', '# frozen_string_literal: true\n\n# Something that a person has to look at.\nclass PaymentReview < ApplicationRecord\n  belongs_to :order\nend\n', 'What a person has to look at.', 'ما يحتاج إلى مراجعة شخص.'),
      put('checkout.rb', 'app/services/checkout.rb', 'Ways to pay, starting a payment, and what a payment means.', 'طرق الدفع وبدء الدفعة وما تعنيه للطلب.'), put('checkouts_controller.rb', 'app/controllers/checkouts_controller.rb', 'The routes of the checkout.', 'مسارات صفحة الدفع.'),
      put('staff_orders_controller.rb', 'app/controllers/staff_orders_controller.rb', 'What the staff may see and do. Closed until you open it.', 'ما يحق لفريق المتجر رؤيته وفعله. مغلق حتى تفتحه.'), put('own_pages.rb', 'app/controllers/concerns/own_pages.rb', 'Takes JSON from the shop’s own pages only.', 'يقبل JSON من صفحات المتجر وحدها.'),
      put('routes.rb', 'config/routes/checkout.rb', 'Which address leads where.', 'أي عنوان يقود إلى أين.'), put('migration.rb', 'db/migrate/20260101000000_create_checkout_tables.rb', 'Creates the tables.', 'ينشئ الجداول.'),
      put('checkout.rake', 'lib/tasks/checkout.rake', 'The job for a scheduler, and a demo order.', 'المهمة المجدولة وطلب للتجربة.'), put('checkout_test.rb', 'test/integration/checkout_test.rb', 'Pay, decline, a lost answer, webhooks, refunds.', 'الدفع والرفض والرد الضائع والإشعارات والاسترداد.'),
    ],
    install: [[flags.files ? 'bundle add bridrail --path ./third_party/bridrail-ruby' : `bundle add bridrail --version ${SDK_VERSION}`, { en: 'the client of the gateway', ar: 'عميل البوابة' }]],
    run: [
      ['bin/rails db:migrate', { en: 'creates the tables', ar: 'ينشئ الجداول' }], ['set -a; . ./.env; set +a; bin/rails server', { en: 'the application, in another', ar: 'والتطبيق في نافذة أخرى' }],
      ['set -a; . ./.env; set +a; bin/rails checkout:demo_order', { en: 'prints the address of an order to pay', ar: 'يطبع عنوان طلب لتدفعه' }], ['bin/rails checkout:run_jobs', { en: 'ships and settles; have a scheduler run it every minute', ar: 'يشحن ويحسم؛ اجعل مجدولًا يشغّله كل دقيقة' }],
    ],
    note: { en: 'These files go into a Rails application (8 or later). Write `draw(:checkout)` into `config/routes.rb`.', ar: 'توضع هذه الملفات داخل تطبيق Rails ‏(8 أو أحدث). اكتب `draw(:checkout)` في `config/routes.rb`.' },
  };
}
