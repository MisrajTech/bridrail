<script lang="ts">
  import CheckoutPage from './CheckoutPage.svelte';
  //@if views
  import StaffPage from './StaffPage.svelte';
  //@end
  import { langOf } from './words.ts';

  // `/orders/<number>`__STAFF_PATH__. With SvelteKit, put the pages in its routes instead.
  const [, area, id = ''] = location.pathname.split('/');
  const locale = langOf(location.search);
</script>

{#if area === 'orders'}
  <CheckoutPage order={id} {locale} />
{/if}
<!--@if views-->
{#if area === 'staff'}
  <StaffPage view={id} {locale} />
{/if}
<!--@end-->
