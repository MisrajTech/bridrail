import { mount } from 'svelte';
import App from './App.svelte';
import './shop.css';
import { dirOf, langOf, words } from './words.ts';

const locale = langOf(location.search);
document.documentElement.lang = locale;
document.documentElement.dir = dirOf(locale);
document.title = words[locale].title;
mount(App, { target: document.getElementById('app')! });
