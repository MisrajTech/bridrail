<script setup lang="ts">
import CheckoutPage from '~/components/CheckoutPage.vue';
import { dirOf, pick, words } from '~/components/words';

/** Where the customer pays, and where they land afterwards. The browser gets the order’s number and nothing else. */
const route = useRoute();
const locale = pick(route.query.lang);
useHead({ title: words[locale].title, htmlAttrs: { lang: locale, dir: dirOf(locale) } });
</script>

<template>
  <CheckoutPage :order="String(route.params.id)" :locale="locale" />
</template>
