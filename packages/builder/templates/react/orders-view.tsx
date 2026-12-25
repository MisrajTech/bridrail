'use client';
import { Price } from 'bridrail-fintech-checkout/react';
//@if chart
import { CHART, barsOf } from './orders-data.ts';
//@end
import { isMoney, labelOf, textOf } from './orders-data.ts';
//@if ts
import type { Column, OrderRow } from './orders-data.ts';
import type { Lang } from './words.ts';

interface Props {
  orders: OrderRow[];
  columns: readonly Column[];
  locale: Lang;
}
//@end

function Cell({ order, column, locale }: { order: OrderRow; column: Column; locale: Lang }) {
  if (isMoney(column)) return <Price amount={order[column]} currency={order.currency} locale={locale} />;
  return <bdi>{textOf(order, column, locale)}</bdi>;
}
//@if table

export function OrdersTable({ orders, columns, locale }: Props) {
  return (
    <div className="scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {labelOf(column, locale)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.reference} data-status={order.status}>
              {columns.map((column) => (
                <td key={column} className={column}>
                  <Cell order={order} column={column} locale={locale} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
//@end
//@if cards

export function OrderCards({ orders, columns, locale }: Props) {
  return (
    <ul className="cards">
      {orders.map((order) => (
        <li key={order.reference} data-status={order.status}>
          <dl>
            {columns.map((column) => (
              <div key={column} className={column}>
                <dt>{labelOf(column, locale)}</dt>
                <dd>
                  <Cell order={order} column={column} locale={locale} />
                </dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
//@end
//@if timeline

export function OrdersTimeline({ orders, columns, locale }: Props) {
  return (
    <ol className="timeline">
      {orders.map((order) => (
        <li key={order.reference} data-status={order.status}>
          <time dateTime={order.createdAt}>{textOf(order, 'createdAt', locale)}</time>
          <p>
            {columns
              .filter((column) => column !== 'createdAt')
              .map((column) => (
                <span key={column} className={column}>
                  <Cell order={order} column={column} locale={locale} />
                </span>
              ))}
          </p>
        </li>
      ))}
    </ol>
  );
}
//@end
//@if chart

/** What was taken on each day. Every value is also in the table below it. */
export function OrdersChart({ orders, locale, title }: { orders: OrderRow[]; locale: Lang; title: string }) {
  const { bars, sum } = barsOf(orders, locale, '__CURRENCY__');
  return (
    <figure className="chart">
      <figcaption>
        <Price amount={sum} currency="__CURRENCY__" locale={locale} />
      </figcaption>
      <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} role="img" aria-label={title}>
        <line x1="0" x2={CHART.width} y1={CHART.floor} y2={CHART.floor} />
        {bars.map(({ label, total, path, middle }, index) => (
          <g key={label}>
            {total > 0 && <path d={path} />}
            {index % 3 === 1 && (
              <text x={middle} y={CHART.height - 8}>
                {label}
              </text>
            )}
          </g>
        ))}
      </svg>
      <table>
        <tbody>
          {bars
            .filter(({ total }) => total > 0)
            .map(({ label, total }) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>
                  <Price amount={total} currency="__CURRENCY__" locale={locale} />
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </figure>
  );
}
//@end
