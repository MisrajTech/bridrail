<script lang="ts">
  //@if chart
  import { barsOf, CHART } from './orders-data.ts';
  //@end
  import { isMoney, labelOf, textOf } from './orders-data.ts';
  //@if ts
  import type { Column, OrderRow, Page } from './orders-data.ts';
  import type { Lang } from './words.ts';
  //@end

  let { orders, page, locale }: { orders: OrderRow[]; page: Page; locale: Lang } = $props();
  //@if chart
  const chart = $derived(barsOf(orders, locale, '__CURRENCY__'));
  //@end
</script>

{#snippet cell(order: OrderRow, column: Column)}
  {#if isMoney(column)}
    <fr-price amount={order[column]} currency={order.currency} {locale}></fr-price>
  {:else}
    <bdi>{textOf(order, column, locale)}</bdi>
  {/if}
{/snippet}

<!--@if table-->
{#if page.kind === 'table'}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll" tabindex="0">
    <table>
      <thead>
        <tr>
          {#each page.columns as column (column)}
            <th scope="col">{labelOf(column, locale)}</th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each orders as order (order.reference)}
          <tr data-status={order.status}>
            {#each page.columns as column (column)}
              <td class={column}>{@render cell(order, column)}</td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
<!--@end-->
<!--@if cards-->
{#if page.kind === 'cards'}
  <ul class="cards">
    {#each orders as order (order.reference)}
      <li data-status={order.status}>
        <dl>
          {#each page.columns as column (column)}
            <div class={column}>
              <dt>{labelOf(column, locale)}</dt>
              <dd>{@render cell(order, column)}</dd>
            </div>
          {/each}
        </dl>
      </li>
    {/each}
  </ul>
{/if}
<!--@end-->
<!--@if timeline-->
{#if page.kind === 'timeline'}
  <ol class="timeline">
    {#each orders as order (order.reference)}
      <li data-status={order.status}>
        <time datetime={order.createdAt}>{textOf(order, 'createdAt', locale)}</time>
        <p>
          {#each page.columns.filter((name) => name !== 'createdAt') as column (column)}
            <span class={column}>{@render cell(order, column)}</span>
          {/each}
        </p>
      </li>
    {/each}
  </ol>
{/if}
<!--@end-->
<!--@if chart-->
<!-- What was taken on each day. Every value is also in the table below it. -->
{#if page.kind === 'chart'}
  <figure class="chart">
    <figcaption><fr-price amount={chart.sum} currency="__CURRENCY__" {locale}></fr-price></figcaption>
    <svg viewBox="0 0 {CHART.width} {CHART.height}" role="img" aria-label={page.title[locale]}>
      <line x1="0" x2={CHART.width} y1={CHART.floor} y2={CHART.floor} />
      {#each chart.bars as bar, index (bar.label)}
        {#if bar.total > 0}<path d={bar.path} />{/if}
        {#if index % 3 === 1}<text x={bar.middle} y={CHART.height - 8}>{bar.label}</text>{/if}
      {/each}
    </svg>
    <table>
      <tbody>
        {#each chart.bars.filter(({ total }) => total > 0) as bar (bar.label)}
          <tr>
            <th scope="row">{bar.label}</th>
            <td><fr-price amount={bar.total} currency="__CURRENCY__" {locale}></fr-price></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </figure>
{/if}
<!--@end-->
