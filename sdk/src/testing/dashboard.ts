// The page at the simulator's own address: every payment, every request and webhook, and buttons to make things go wrong.
import { currencyDigits } from '../money.ts';
import { ACTORS } from './actors.ts';
import { signSvg } from './signs.ts';

const words = {
  en: {
    title: 'Practice providers', lead: 'Your shop thinks it is talking to a payment provider. It is talking to this program on your computer. Every payment it makes appears here, with each request and each webhook. No money moves.', other: 'العربية',
    payments: 'Payments', none: 'No payments yet. Point your shop at this address and make one.', timeline: 'What happened', pick: 'Choose a payment, or watch everything.', all: 'Everything', open: 'Open its payment page',
    next: 'Make the next request fail', provider: 'Provider', any: 'Any', operation: 'Request', kind: 'What goes wrong', kinds: { down: 'It never arrives', busy: 'Too many requests (429)', error: 'Server error (500)', gone: 'Cut before the provider acts', lost: 'Provider acts, answer is lost', garbled: 'Unreadable answer', slow: 'Two seconds late' }, arm: 'Make it fail', armed: 'Will fail', clear: 'Clear',
    hooks: 'Webhooks', copies: 'Send each one twice', shuffle: 'Out of order', forge: 'Add a forged one', drop: 'Never deliver', delay: 'Wait (ms)', latency: 'Slow every request by (ms)',
    replay: 'Send again', fake: 'Send a forged copy', report: 'Settlement report', csv: 'CSV', reset: 'Clear all payments', columns: ['Provider', 'Paid', 'Refunded', 'Paid out to you'], sent: 'Sent', answered: 'Answered', cut: 'No answer',
    states: { open: 'Waiting for the customer', pending: 'Processing', paid: 'Paid', reserved: 'Held', declined: 'Refused', left: 'Canceled', expired: 'Expired', voided: 'Released' }, refunded: 'refunded',
    what: { customer: 'Customer', webhook: 'Webhook', forged: 'Forged webhook', no_address: 'No webhook: nobody gave an address', no_secret: 'No webhook: its secret is not set', dropped: 'Webhook dropped, as you asked' },
  },
  ar: {
    title: 'مزوّدو التدريب', lead: 'يظن متجرك أنه يخاطب مزوّد دفع، وهو يخاطب هذا البرنامج على جهازك. كل عملية دفع ينشئها تظهر هنا، مع كل طلب وكل إشعار webhook. لا ينتقل أي مال.', other: 'English',
    payments: 'عمليات الدفع', none: 'لا توجد عمليات بعد. وجّه متجرك إلى هذا العنوان وأنشئ واحدة.', timeline: 'ما الذي حدث', pick: 'اختر عملية، أو تابع كل شيء.', all: 'كل شيء', open: 'افتح صفحة الدفع',
    next: 'اجعل الطلب القادم يفشل', provider: 'المزوّد', any: 'أي واحد', operation: 'الطلب', kind: 'ما الذي يتعطل', kinds: { down: 'لا يصل أبدًا', busy: 'طلبات كثيرة (429)', error: 'خطأ في الخادم (500)', gone: 'ينقطع قبل أن ينفّذ المزوّد', lost: 'ينفّذ المزوّد ويضيع الجواب', garbled: 'جواب لا يُقرأ', slow: 'يتأخر ثانيتين' }, arm: 'فعّل العطل', armed: 'سيفشل', clear: 'امسح',
    hooks: 'إشعارات webhook', copies: 'أرسل كل إشعار مرتين', shuffle: 'بغير ترتيب', forge: 'أضف إشعارًا مزوّرًا', drop: 'لا توصلها أبدًا', delay: 'انتظر (م.ث)', latency: 'أبطئ كل طلب (م.ث)',
    replay: 'أعد إرساله', fake: 'أرسل نسخة مزوّرة', report: 'تقرير التسوية', csv: 'CSV', reset: 'امسح كل العمليات', columns: ['المزوّد', 'المدفوع', 'المسترد', 'ما يصل إليك'], sent: 'أُرسل', answered: 'الجواب', cut: 'لا جواب',
    states: { open: 'بانتظار العميل', pending: 'قيد المعالجة', paid: 'مدفوعة', reserved: 'محجوزة', declined: 'مرفوضة', left: 'ملغاة', expired: 'منتهية المهلة', voided: 'أُفرج عنها' }, refunded: 'مستردّ',
    what: { customer: 'العميل', webhook: 'إشعار webhook', forged: 'إشعار مزوّر', no_address: 'لا إشعار: لم يعطِ أحد عنوانًا', no_secret: 'لا إشعار: لم يُضبط سرّه', dropped: 'أُسقط الإشعار كما طلبت' },
  },
};

const css = `*{box-sizing:border-box}body{margin:0;background:#fff;color:#232323;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}[dir=rtl]{line-height:1.7}header{background:#1e2856;color:#fff;padding:20px clamp(16px,3vw,40px);display:flex;flex-wrap:wrap;gap:8px 32px;align-items:end;justify-content:space-between}header a{color:#77fba4;padding:10px 0}h1{font-size:28px;margin:0;font-weight:500}header p{max-width:62em;margin:6px 0 0}h2{font-size:18px;margin:0 0 10px;font-weight:600}
main{display:grid;grid-template-columns:minmax(270px,1fr) minmax(0,2fr);gap:24px;padding:24px clamp(16px,3vw,40px)}@media(max-width:820px){main{grid-template-columns:minmax(0,1fr)}}ul,ol{list-style:none;margin:0;padding:0;display:grid;gap:8px}button,select,input{font:inherit;color:inherit}button{border:0;border-radius:12px;background:#efefec;min-height:44px;padding:8px 14px;cursor:pointer;text-align:start}button:hover{background:#e0e0dc}button.go{background:#0445f5;color:#fff}button.go:hover{background:#0338c9}:focus-visible{outline:3px solid #0445f5;outline-offset:2px}
.pay{width:100%;display:grid;grid-template-columns:1fr auto;gap:0 12px;border-radius:16px}.pay[aria-pressed=true]{background:#e4eaff;box-shadow:inset 0 0 0 2px #0445f5}.pay small{color:#565653}.money{white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600}.state::before{content:"";display:inline-block;width:10px;height:10px;border-radius:50%;background:#8b8b87;margin-inline-end:6px}.s-paid::before{background:#0a8a45}.s-declined::before,.s-expired::before,.s-left::before{background:#b45309;border-radius:2px}.s-reserved::before,.s-pending::before{background:#0445f5}
.row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:end;margin-bottom:12px}.row label{display:grid;font-size:14px;color:#565653;gap:2px}.row label.tick{display:flex;align-items:center;gap:8px;color:inherit;font-size:16px;min-height:44px}.tick input{width:20px;height:20px;accent-color:#0445f5}select,input[type=number]{min-height:44px;border:1.5px solid #8b8b87;border-radius:12px;padding:6px 10px;background:#fff;max-width:100%}input[type=number]{width:7em}.box{background:#efefec;border-radius:20px;padding:18px;margin-bottom:20px}.box button:not(.go){background:#fff}
details{border:1px solid #cfcfcb;border-radius:14px;padding:0 14px}summary{cursor:pointer;padding:10px 0;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}summary b{font-weight:600}summary code,summary small{color:#565653;font-size:13.5px}summary .end{margin-inline-start:auto}pre{direction:ltr;text-align:left;background:#1e2856;color:#e9edff;border-radius:12px;padding:12px;overflow:auto;font:13px/1.6 ui-monospace,Menlo,Consolas,monospace;max-height:340px;margin:0 0 12px;white-space:pre-wrap;overflow-wrap:anywhere}.fault{color:#8a3a00;font-weight:600}.none{color:#565653}table{border-collapse:collapse;width:100%}td,th{text-align:start;padding:6px 8px;border-top:1px solid #cfcfcb}`;

/** Runs in the page. It gets its words and signs as data, so that nothing is written into the script. */
function run(this: any): void {
  const page = this as any; const { document: d, setInterval: every, fetch: get, encodeURIComponent: enc } = page;
  const { w, names, digits, signs } = JSON.parse(d.getElementById('data').textContent);
  const $ = (id: string) => d.getElementById(id);
  const make = (tag: string, attributes: Record<string, any> = {}, ...children: any[]) => { const node = d.createElement(tag); for (const [name, value] of Object.entries(attributes)) { if (name.startsWith('on')) node.addEventListener(name.slice(2), value); else if (value !== undefined && value !== false) node.setAttribute(name, value === true ? '' : value); } node.append(...children.filter((child) => child !== undefined)); return node; };
  const money = (minor: number, currency: string) => { const box = make('bdi', { class: 'money', dir: 'ltr' }); const sign = make('span'); sign.innerHTML = signs[currency] ?? ''; const places = digits[currency] ?? 2; const text = String(Math.abs(minor)).padStart(places + 1, '0'); box.append(sign, signs[currency] ? '' : currency, `\u00a0${minor < 0 ? '\u2212' : ''}${places ? `${text.slice(0, -places)}.${text.slice(-places)}` : text}`); return box; };
  const post = (path: string, body: unknown = {}, method = 'POST') => get(`/control/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(load);
  const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };
  let chosen = ''; let seen = '';
  const open = new Set<number>();
  function row(entry: any) {
    const { request, response } = entry;
    const name = entry.kind === 'call' ? entry.what : entry.kind === 'customer' ? `${w.what.customer}: ${entry.what}` : entry.kind === 'webhook' ? (entry.forged ? w.what.forged : w.what.webhook) : w.what[entry.what] ?? entry.what;
    const head = [make('b', {}, make('bdi', {}, name)), make('small', {}, make('bdi', {}, names[entry.provider] ?? entry.provider)), entry.fault ? make('span', { class: 'fault' }, w.kinds[entry.fault]) : undefined, make('small', { class: 'end' }, make('bdi', { dir: 'ltr' }, `${new Date(entry.at).toLocaleTimeString('en-GB')}${response ? ` · ${response.status}` : request ? ` · ${w.cut}` : ''}`))];
    if (!request) return make('li', { class: 'none' }, make('div', {}, ...head.flatMap((x) => (x ? [x, ' '] : []))));
    const box = make('details', { open: open.has(entry.id), ontoggle: (event: any) => { if (event.target.open) open.add(entry.id); else open.delete(entry.id); } }, make('summary', {}, ...head),
      make('small', {}, w.sent), make('pre', { tabindex: '0' }, `${request.method} ${request.url}\n${Object.entries(request.headers).map(([key, value]) => `${key}: ${value}`).join('\n')}\n\n${pretty(request.body)}`), ...(response ? [make('small', {}, w.answered), make('pre', { tabindex: '0' }, `${response.status}\n${pretty(response.body)}`)] : []));
    if (entry.delivery !== undefined) box.append(make('div', { class: 'row' }, make('button', { type: 'button', onclick: () => post(`webhooks/${entry.delivery}`) }, w.replay), make('button', { type: 'button', onclick: () => post(`webhooks/${entry.delivery}`, { forged: true }) }, w.fake)));
    return make('li', {}, box);
  }
  async function load() {
    const state = await get('/control').then((answer: any) => answer.json()).catch(() => undefined);
    if (!state) return;
    const text = JSON.stringify(state) + chosen;
    if (text === seen) return;
    seen = text;
    const focus = d.activeElement?.id;
    $('payments').replaceChildren(...state.payments.map((payment: any) => make('li', {}, make('button', { type: 'button', class: 'pay', id: `p-${payment.id}`, 'aria-pressed': String(chosen === payment.id), onclick: () => { chosen = chosen === payment.id ? '' : payment.id; void load(); } }, make('b', {}, make('bdi', {}, payment.reference || payment.id)), money(payment.amount, payment.currency), make('small', { class: `state s-${payment.state}` }, `${w.states[payment.state]}${payment.reason ? `: ${payment.reason}` : ''}`), make('small', {}, make('bdi', {}, names[payment.provider]), ...(payment.refunded ? [' · ', w.refunded, ' ', money(payment.refunded, payment.currency)] : []))), ...(chosen === payment.id && ['open', 'declined'].includes(payment.state) ? [make('a', { href: `/page/${enc(payment.id)}`, target: '_blank' }, w.open)] : []))));
    $('none').hidden = state.payments.length > 0;
    $('timeline').replaceChildren(...state.timeline.filter((entry: any) => !chosen || entry.payment === chosen).reverse().slice(0, 200).map(row));
    $('armed').replaceChildren(...state.faults.map((fault: any) => make('li', { class: 'fault' }, `${w.armed}: ${w.kinds[fault.kind]} (${names[fault.provider] ?? w.any}, ${fault.operation ?? w.any})`)));
    for (const name of ['shuffle', 'forge', 'drop']) $(name).checked = state.settings.webhooks[name];
    $('copies').checked = state.settings.webhooks.copies > 1;
    for (const [name, value] of [['delay', state.settings.webhooks.delayMs], ['latency', state.settings.latencyMs]]) if (d.activeElement !== $(name)) $(name).value = value;
    const report = await get('/control/settlement').then((answer: any) => answer.json());
    $('report').replaceChildren(...(report.totals.length ? [make('tr', {}, ...w.columns.map((text: string) => make('th', { scope: 'col' }, text)))] : []), ...report.totals.map((total: any) => make('tr', {}, make('th', { scope: 'row' }, make('bdi', {}, names[total.provider])), make('td', {}, money(total.gross, total.currency)), make('td', {}, money(-total.refunded, total.currency)), make('td', {}, money(total.net, total.currency)))));
    if (focus) $(focus)?.focus();
  }
  $('arm').addEventListener('click', () => post('faults', { kind: $('kind').value, ...($('provider').value ? { provider: $('provider').value } : {}), ...($('operation').value ? { operation: $('operation').value } : {}) }));
  $('clear').addEventListener('click', () => post('faults', {}, 'DELETE'));
  $('reset').addEventListener('click', () => { chosen = ''; void post('reset'); });
  for (const name of ['shuffle', 'forge', 'drop']) $(name).addEventListener('change', () => post('settings', { webhooks: { [name]: $(name).checked } }));
  $('copies').addEventListener('change', () => post('settings', { webhooks: { copies: $('copies').checked ? 2 : 1 } }));
  $('delay').addEventListener('change', () => post('settings', { webhooks: { delayMs: Number($('delay').value) } }));
  $('latency').addEventListener('change', () => post('settings', { latencyMs: Number($('latency').value) }));
  void load(); every(load, 1200);
}

export function dashboard(lang: 'ar' | 'en'): string {
  const w = words[lang];
  const names = Object.fromEntries(Object.entries(ACTORS).map(([id, { name }]) => [id, name]));
  const known = ['SAR', 'AED', 'OMR', 'TRY', 'KWD', 'BHD', 'JOD', 'QAR', 'EGP', 'USD', 'EUR', 'GBP'];
  const signs = Object.fromEntries(known.map((currency) => [currency, signSvg(currency)]).filter(([, svg]) => svg!.startsWith('<svg')));
  const data = JSON.stringify({ w, names, signs, digits: Object.fromEntries(known.map((currency) => [currency, currencyDigits(currency)])) }).replaceAll('<', '\\u003c');
  const options = (entries: [string, string][]) => entries.map(([value, text]) => `<option value="${value}">${text}</option>`).join('');
  const other = lang === 'ar' ? 'en' : 'ar';
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><style>${css}</style></head><body>
<header><div><h1>${w.title}</h1><p>${w.lead}</p></div><a href="/?lang=${other}" lang="${other}">${w.other}</a></header><main>
<div><h2>${w.payments}</h2><p id="none" class="none">${w.none}</p><ul id="payments"></ul><h2 style="margin-top:28px">${w.report}</h2><table id="report"></table><p><a href="/control/settlement?format=csv">${w.csv}</a></p><button type="button" id="reset">${w.reset}</button></div>
<div><section class="box"><h2>${w.next}</h2><div class="row"><label>${w.kind}<select id="kind">${options(Object.entries(w.kinds))}</select></label><label>${w.provider}<select id="provider">${options([['', w.any], ...Object.entries(names)])}</select></label><label>${w.operation}<select id="operation">${options([['', w.any], ...['create', 'retrieve', 'capture', 'void', 'refund'].map((name): [string, string] => [name, name])])}</select></label><button type="button" class="go" id="arm">${w.arm}</button><button type="button" id="clear">${w.clear}</button></div><ul id="armed" aria-live="polite"></ul>
<h2>${w.hooks}</h2><div class="row">${(['copies', 'shuffle', 'forge', 'drop'] as const).map((name) => `<label class="tick"><input type="checkbox" id="${name}">${w[name]}</label>`).join('')}<label>${w.delay}<input type="number" id="delay" min="0" max="60000"></label><label>${w.latency}<input type="number" id="latency" min="0" max="60000"></label></div></section>
<h2>${w.timeline}</h2><p class="none">${w.pick}</p><ol id="timeline"></ol></div></main>
<script type="application/json" id="data">${data}</script><script>(${run.toString()}).call(globalThis)</script></body></html>`;
}
