import { createApp } from 'vue';
import App from './App.vue';
import './shop.css';
import { dirOf, langOf, words } from './words.ts';

const locale = langOf(location.search);
document.documentElement.lang = locale;
document.documentElement.dir = dirOf(locale);
document.title = words[locale].title;
createApp(App).mount('#app');
