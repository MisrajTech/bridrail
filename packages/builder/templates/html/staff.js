// The pages for the people who run the shop: `/staff/<page>`. The server refuses everybody until `isStaff` is written.
//@if chart
import { barsOf, CHART } from './orders-data.js';
//@end
import { isMoney, labelOf, loadOrders, textOf } from './orders-data.js';
import { pages, words } from './words.js';

/** Text and attributes only, never markup, so that nothing from an order can become a script. */
function el(tag, attributes = {}, ...children) {
  const svg = ['svg', 'line', 'path', 'text'].includes(tag);
  const node = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}
const price = (amount, currency, locale) => el('fr-price', { amount, currency, locale });
const cell = (order, column, locale) =>
  isMoney(column) ? price(order[column], order.currency, locale) : el('bdi', {}, textOf(order, column, locale));

const views = {
  //@if table
  table: (orders, { columns }, locale) =>
    el(
      'div',
      { class: 'scroll', tabindex: 0 },
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, ...columns.map((column) => el('th', { scope: 'col' }, labelOf(column, locale))))),
        el(
          'tbody',
          {},
          ...orders.map((order) =>
            el(
              'tr',
              { 'data-status': order.status },
              ...columns.map((column) => el('td', { class: column }, cell(order, column, locale))),
            ),
          ),
        ),
      ),
    ),
  //@end
  //@if cards
  cards: (orders, { columns }, locale) =>
    el(
      'ul',
      { class: 'cards' },
      ...orders.map((order) => {
        const fields = columns.map((column) =>
          el(
            'div',
            { class: column },
            el('dt', {}, labelOf(column, locale)),
            el('dd', {}, cell(order, column, locale)),
          ),
        );
        return el('li', { 'data-status': order.status }, el('dl', {}, ...fields));
      }),
    ),
  //@end
  //@if timeline
  timeline: (orders, { columns }, locale) =>
    el(
      'ol',
      { class: 'timeline' },
      ...orders.map((order) => {
        const fields = columns
          .filter((column) => column !== 'createdAt')
          .map((column) => el('span', { class: column }, cell(order, column, locale)));
        const time = el('time', { datetime: order.createdAt }, textOf(order, 'createdAt', locale));
        return el('li', { 'data-status': order.status }, time, el('p', {}, ...fields));
      }),
    ),
  //@end
  //@if chart
  /** What was taken on each day. Every value is also in the table below it. */
  chart: (orders, { title }, locale) => {
    const { bars, sum } = barsOf(orders, locale, '__CURRENCY__');
    const taken = bars.filter(({ total }) => total > 0);
    const names = bars.filter((_, index) => index % 3 === 1);
    return el(
      'figure',
      { class: 'chart' },
      el('figcaption', {}, price(sum, '__CURRENCY__', locale)),
      el(
        'svg',
        { viewBox: `0 0 ${CHART.width} ${CHART.height}`, role: 'img', 'aria-label': title[locale] },
        el('line', { x1: 0, x2: CHART.width, y1: CHART.floor, y2: CHART.floor }),
        ...taken.map(({ path }) => el('path', { d: path })),
        ...names.map(({ middle, label }) => el('text', { x: middle, y: CHART.height - 8 }, label)),
      ),
      el(
        'table',
        {},
        el(
          'tbody',
          {},
          ...taken.map(({ label, total }) =>
            el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, price(total, '__CURRENCY__', locale))),
          ),
        ),
      ),
    );
  },
  //@end
};

export async function showStaff(main, view, locale) {
  const page = pages.find(({ id }) => id === view);
  const text = words[locale];
  main.className = 'shop staff';
  const links = pages.map(({ id, title }) => {
    const current = id === view ? { 'aria-current': 'page' } : {};
    return el('a', { href: `/staff/${id}?lang=${locale}`, ...current }, title[locale]);
  });
  const status = el('p', { role: 'status' }, page ? text.loading : '');
  main.replaceChildren(el('nav', {}, ...links), el('h1', {}, page ? page.title[locale] : text.noPage), status);
  if (!page) return;
  const loaded = await loadOrders(page);
  if (loaded.state !== 'ready') status.textContent = text[loaded.state];
  else if (loaded.orders.length === 0) status.textContent = text.empty;
  else status.replaceWith(views[page.kind](loaded.orders, page, locale));
}
