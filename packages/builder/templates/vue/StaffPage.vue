<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { loadOrders } from './orders-data.ts';
//@if ts
import type { Loaded } from './orders-data.ts';
//@end
import OrdersView from './OrdersView.vue';
import { dirOf, pages, words } from './words.ts';
//@if ts
import type { Lang } from './words.ts';
//@end

// The pages for the people who run the shop: `/staff/<page>`. The server refuses everybody until `isStaff` is written.
__PROPS__;
const page = pages.find(({ id }) => id === props.view);
const loaded = ref<Loaded>({ state: 'loading' });
onMounted(async () => {
  // The elements that draw the prices are for the browser only.
  await import('bridrail-fintech-checkout');
  //@if signs
  await import('./signs.ts');
  //@end
  if (page) loaded.value = await loadOrders(page);
});
</script>

<template>
  <main class="shop staff" :lang="locale" :dir="dirOf(locale)">
    <nav>
      <a
        v-for="{ id, title } in pages"
        :key="id"
        :href="`/staff/${id}?lang=${locale}`"
        :aria-current="id === view ? 'page' : undefined"
        >{{ title[locale] }}</a
      >
    </nav>
    <h1>{{ page ? page.title[locale] : words[locale].noPage }}</h1>
    <div v-if="page" role="status">
      <p v-if="loaded.state !== 'ready'">{{ words[locale][loaded.state] }}</p>
      <p v-else-if="loaded.orders.length === 0">{{ words[locale].empty }}</p>
    </div>
    <OrdersView
      v-if="page && loaded.state === 'ready' && loaded.orders.length > 0"
      :orders="loaded.orders"
      :page="page"
      :locale="locale"
    />
  </main>
</template>
