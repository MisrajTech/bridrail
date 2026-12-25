<script lang="ts">
  import 'bridrail-fintech-checkout';
  import { onMount } from 'svelte';
  import { loadOrders } from './orders-data.ts';
  //@if ts
  import type { Loaded } from './orders-data.ts';
  //@end
  import OrdersView from './OrdersView.svelte';
  //@if signs
  import './signs.ts';
  //@end
  import { dirOf, pages, words } from './words.ts';
  //@if ts
  import type { Lang } from './words.ts';
  //@end

  // The pages for the people who run the shop: `/staff/<page>`. The server refuses everybody until `isStaff` is written.
  let { view, locale }: { view: string; locale: Lang } = $props();
  const page = $derived(pages.find(({ id }) => id === view));
  let loaded = $state<Loaded>({ state: 'loading' });
  onMount(async () => {
    if (page) loaded = await loadOrders(page);
  });
</script>

<main class="shop staff" lang={locale} dir={dirOf(locale)}>
  <nav>
    {#each pages as { id, title } (id)}
      <a href="/staff/{id}?lang={locale}" aria-current={id === view ? 'page' : undefined}>{title[locale]}</a>
    {/each}
  </nav>
  <h1>{page ? page.title[locale] : words[locale].noPage}</h1>
  {#if page}
    <div role="status">
      {#if loaded.state !== 'ready'}
        <p>{words[locale][loaded.state]}</p>
      {:else if loaded.orders.length === 0}
        <p>{words[locale].empty}</p>
      {/if}
    </div>
    {#if loaded.state === 'ready' && loaded.orders.length > 0}
      <OrdersView orders={loaded.orders} {page} {locale} />
    {/if}
  {/if}
</main>
