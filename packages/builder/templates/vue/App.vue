<script setup lang="ts">
import CheckoutPage from './CheckoutPage.vue';
//@if views
import StaffPage from './StaffPage.vue';
//@end
import { langOf } from './words.ts';

// `/orders/<number>`__STAFF_PATH__. With Vue Router, put the pages there instead.
const [, area, id = ''] = location.pathname.split('/');
const locale = langOf(location.search);
</script>

<template>
  <CheckoutPage v-if="area === 'orders'" :order="id" :locale="locale" />
  <!--@if views-->
  <StaffPage v-if="area === 'staff'" :view="id" :locale="locale" />
  <!--@end-->
</template>
