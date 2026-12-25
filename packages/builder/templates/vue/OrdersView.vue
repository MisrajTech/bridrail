<script setup lang="ts">
//@if chart
import { computed } from 'vue';
import { barsOf, CHART } from './orders-data.ts';
//@end
import { isMoney, labelOf, textOf } from './orders-data.ts';
//@if ts
import type { OrderRow, Page } from './orders-data.ts';
import type { Lang } from './words.ts';
//@end

__PROPS__;
//@if chart
const chart = computed(() => barsOf(props.orders, props.locale, '__CURRENCY__'));
//@end
</script>

<template>
  <!--@if table-->
  <div v-if="page.kind === 'table'" class="scroll" tabindex="0">
    <table>
      <thead>
        <tr>
          <th v-for="column in page.columns" :key="column" scope="col">{{ labelOf(column, locale) }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="order in orders" :key="order.reference" :data-status="order.status">
          <td v-for="column in page.columns" :key="column" :class="column">
            <fr-price
              v-if="isMoney(column)"
              :amount.attr="order[column]"
              :currency.attr="order.currency"
              :locale.attr="locale"
            />
            <bdi v-else>{{ textOf(order, column, locale) }}</bdi>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <!--@end-->
  <!--@if cards-->
  <ul v-if="page.kind === 'cards'" class="cards">
    <li v-for="order in orders" :key="order.reference" :data-status="order.status">
      <dl>
        <div v-for="column in page.columns" :key="column" :class="column">
          <dt>{{ labelOf(column, locale) }}</dt>
          <dd>
            <fr-price
              v-if="isMoney(column)"
              :amount.attr="order[column]"
              :currency.attr="order.currency"
              :locale.attr="locale"
            />
            <bdi v-else>{{ textOf(order, column, locale) }}</bdi>
          </dd>
        </div>
      </dl>
    </li>
  </ul>
  <!--@end-->
  <!--@if timeline-->
  <ol v-if="page.kind === 'timeline'" class="timeline">
    <li v-for="order in orders" :key="order.reference" :data-status="order.status">
      <time :datetime="order.createdAt">{{ textOf(order, 'createdAt', locale) }}</time>
      <p>
        <span v-for="column in page.columns.filter((name) => name !== 'createdAt')" :key="column" :class="column">
          <fr-price
            v-if="isMoney(column)"
            :amount.attr="order[column]"
            :currency.attr="order.currency"
            :locale.attr="locale"
          />
          <bdi v-else>{{ textOf(order, column, locale) }}</bdi>
        </span>
      </p>
    </li>
  </ol>
  <!--@end-->
  <!--@if chart-->
  <!-- What was taken on each day. Every value is also in the table below it. -->
  <figure v-if="page.kind === 'chart'" class="chart">
    <figcaption><fr-price :amount.attr="chart.sum" currency="__CURRENCY__" :locale.attr="locale" /></figcaption>
    <svg :viewBox="`0 0 ${CHART.width} ${CHART.height}`" role="img" :aria-label="page.title[locale]">
      <line x1="0" :x2="CHART.width" :y1="CHART.floor" :y2="CHART.floor" />
      <g v-for="(bar, index) in chart.bars" :key="bar.label">
        <path v-if="bar.total > 0" :d="bar.path" />
        <text v-if="index % 3 === 1" :x="bar.middle" :y="CHART.height - 8">{{ bar.label }}</text>
      </g>
    </svg>
    <table>
      <tbody>
        <tr v-for="bar in chart.bars.filter(({ total }) => total > 0)" :key="bar.label">
          <th scope="row">{{ bar.label }}</th>
          <td><fr-price :amount.attr="bar.total" currency="__CURRENCY__" :locale.attr="locale" /></td>
        </tr>
      </tbody>
    </table>
  </figure>
  <!--@end-->
</template>
