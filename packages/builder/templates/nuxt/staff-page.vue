<script setup lang="ts">
import StaffPage from '~/components/StaffPage.vue';
import { dirOf, pick } from '~/components/words';

const route = useRoute();
const locale = pick(route.query.lang);
useHead({ htmlAttrs: { lang: locale, dir: dirOf(locale) } });
</script>

<template>
  <StaffPage :view="String(route.params.view)" :locale="locale" />
</template>
