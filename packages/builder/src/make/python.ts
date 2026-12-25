// Django and FastAPI. Both share the checkout itself; each has an order table of its own kind.
import type { Stack } from './gateway.ts';
import { file, render, type Context } from './kit.ts';

/** The client is on PyPI, so it is always asked for there. Its releases do not follow each one of the SDK, and before 1.0 only a new minor version may break something. */
const CLIENT = 'bridrail-fintech>=0.2.0,<0.3';
const make = (context: Context, more: Record<string, boolean> = {}) => (template: string, path: string, en: string, ar: string) => file(path, render(template, { ...context.flags, ...more }, context.names), en, ar);
const VENV = { en: 'the application’s packages', ar: 'حزم التطبيق' };
const shared = (context: Context, at: string, tests: string, kind: string) => {
  const put = make(context, { [kind]: true });
  return [
    put('python/checkout.py', `${at}checkout.py`, 'Ways to pay, starting a payment, and what a payment means.', 'طرق الدفع وبدء الدفعة وما تعنيه للطلب.'), put('python/jobs.py', `${at}jobs.py`, 'Ships paid orders and settles open ones.', 'يشحن الطلبات المدفوعة ويحسم المفتوحة.'),
    put('python/staff.py', `${at}staff.py`, 'What the staff may see. Closed until you open it.', 'ما يحق لفريق المتجر رؤيته. مغلق حتى تفتحه.'), put('python/demo_order.py', `${at}demo_order.py`, 'Makes an order to try with.', 'ينشئ طلبًا للتجربة.'),
    put('python/test_checkout.py', tests, 'Pay, decline, a lost answer, webhooks, refunds.', 'الدفع والرفض والرد الضائع والإشعارات والاسترداد.'), file(`${at}__init__.py`, '', 'Makes this directory a package.', 'يجعل هذا المجلد حزمة.'),
  ];
};
const requirements = (lines: string[]) => [file('requirements.txt', `${lines.join('\n')}\n`, 'What the application needs.', 'ما يحتاجه التطبيق.')];

export function fastapi(context: Context): Stack {
  const put = make(context);
  return {
    settings: 'app/', test: '.venv/bin/python -m pytest -q',
    files: [
      ...shared(context, 'app/', 'tests/test_checkout.py', 'fastapi'), put('fastapi/main.py', 'app/main.py', 'The routes of the checkout and of the staff.', 'مسارات صفحة الدفع وفريق المتجر.'), put('fastapi/orders.py', 'app/orders.py', 'The order table, and the conditions that keep it right.', 'جدول الطلبات والشروط التي تحفظ صحته.'),
      ...requirements(['fastapi>=0.120,<1', 'python-dotenv>=1.1', 'sqlalchemy>=2.0,<3', 'uvicorn>=0.40', CLIENT]), file('requirements-dev.txt', '-r requirements.txt\nhttpx>=0.28\npytest>=9\n', 'What the tests need as well.', 'ما تحتاجه الاختبارات أيضًا.'),
      file('pyproject.toml', `[project]\nname = "${context.design.name}"\nversion = "0.1.0"\nrequires-python = ">=3.11"\n\n[tool.pytest.ini_options]\npythonpath = ["."]\ntestpaths = ["tests"]\n\n[tool.black]\nline-length = 120\n`, 'Settings of the Python tools.', 'إعدادات أدوات Python.'),
    ],
    install: [['python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt', VENV]],
    run: [['.venv/bin/uvicorn app.main:app --env-file .env --reload --port 8000', { en: 'the application, in another', ar: 'والتطبيق في نافذة أخرى' }], ['.venv/bin/dotenv run -- .venv/bin/python -m app.demo_order', { en: 'prints the address of an order to pay', ar: 'يطبع عنوان طلب لتدفعه' }]],
    env: [{ name: 'DATABASE_URL', secret: true, optional: true, about: { en: 'Another database, in SQLAlchemy’s form. Default sqlite:///shop.db.', ar: 'قاعدة بيانات أخرى بصيغة SQLAlchemy. القيمة الافتراضية sqlite:///shop.db.' } }],
  };
}

export function django(context: Context): Stack {
  const put = make(context);
  const entry = (name: string, body: string, en: string, ar: string) => file(name, `${body}\n`, en, ar);
  return {
    settings: 'shop/', test: '.venv/bin/python -m pytest -q',
    files: [
      ...shared(context, 'shop/', 'tests/test_checkout.py', 'django'), put('django/models.py', 'shop/models.py', 'Orders, refunds, and what a person has to look at.', 'الطلبات والاستردادات وما يحتاج إلى مراجعة شخص.'), put('django/orders.py', 'shop/orders.py', 'Every change of an order, with its conditions.', 'كل تغيير على الطلب مع شروطه.'),
      put('django/views.py', 'shop/views.py', 'The routes of the checkout and of the staff.', 'مسارات صفحة الدفع وفريق المتجر.'), put('django/migration.py', 'shop/migrations/0001_initial.py', 'Creates the tables.', 'ينشئ الجداول.'), file('shop/migrations/__init__.py', '', 'Makes this directory a package.', 'يجعل هذا المجلد حزمة.'),
      make(context, { 'jobs-command': true })('django/command.py', 'shop/management/commands/run_jobs.py', 'For a scheduler, every minute.', 'لمهمة مجدولة كل دقيقة.'), put('django/command.py', 'shop/management/commands/demo_order.py', 'Makes an order to try with.', 'ينشئ طلبًا للتجربة.'),
      put('django/settings.py', 'project/settings.py', 'Django’s settings.', 'إعدادات Django.'), put('django/urls.py', 'project/urls.py', 'Which address leads where.', 'أي عنوان يقود إلى أين.'), file('project/__init__.py', '', 'Makes this directory a package.', 'يجعل هذا المجلد حزمة.'),
      entry('project/wsgi.py', 'import os\n\nfrom django.core.wsgi import get_wsgi_application\n\nos.environ.setdefault("DJANGO_SETTINGS_MODULE", "project.settings")\napplication = get_wsgi_application()', 'For the web server.', 'لخادم الويب.'),
      entry('manage.py', '#!/usr/bin/env python\nimport os\nimport sys\n\nfrom django.core.management import execute_from_command_line\nfrom dotenv import load_dotenv\n\nif __name__ == "__main__":\n    load_dotenv()\n    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "project.settings")\n    execute_from_command_line(sys.argv)', 'Django’s commands.', 'أوامر Django.'),
      ...requirements(['django>=5.2,<7', 'python-dotenv>=1.1', CLIENT]), file('requirements-dev.txt', '-r requirements.txt\npytest>=9\npytest-django>=4.11\n', 'What the tests need as well.', 'ما تحتاجه الاختبارات أيضًا.'),
      file('pyproject.toml', `[project]\nname = "${context.design.name}"\nversion = "0.1.0"\nrequires-python = ">=3.12"\n\n[tool.pytest.ini_options]\nDJANGO_SETTINGS_MODULE = "project.settings"\npythonpath = ["."]\ntestpaths = ["tests"]\n\n[tool.black]\nline-length = 120\n`, 'Settings of the Python tools.', 'إعدادات أدوات Python.'),
    ],
    install: [['python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt', VENV]],
    run: [
      ['.venv/bin/python manage.py migrate && .venv/bin/python manage.py runserver', { en: 'the application, in another', ar: 'والتطبيق في نافذة أخرى' }], ['.venv/bin/python manage.py demo_order', { en: 'prints the address of an order to pay', ar: 'يطبع عنوان طلب لتدفعه' }],
      ['.venv/bin/python manage.py run_jobs', { en: 'ships and settles; have a scheduler run it every minute', ar: 'يشحن ويحسم؛ اجعل مجدولًا يشغّله كل دقيقة' }],
    ],
    env: [{ name: 'DJANGO_SECRET_KEY', secret: true, optional: true, about: { en: 'Required in production.', ar: 'مطلوب في الإنتاج.' } }, { name: 'ALLOWED_HOSTS', secret: false, optional: true, about: { en: 'Your host names, with commas between them.', ar: 'أسماء نطاقاتك وبينها فواصل.' } }],
  };
}
