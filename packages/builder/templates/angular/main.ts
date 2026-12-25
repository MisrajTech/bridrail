import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app.ts';
import { dirOf, langOf, words } from './app/words.ts';

const locale = langOf(location.search);
document.documentElement.lang = locale;
document.documentElement.dir = dirOf(locale);
document.title = words[locale].title;
bootstrapApplication(App).catch((error: unknown) => console.error(error));
