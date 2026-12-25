// Copies the browser part of the checkout into the website:  npm run website
import { cpSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = dirname(fileURLToPath(import.meta.resolve('bridrail-fintech-checkout')));
cpSync(from, '../__PUBLIC_DIR__/bridrail', { recursive: true, filter: (path) => !path.endsWith('.d.ts') });
// The few files of the SDK that are made for a browser: amounts and errors, and nothing about providers.
const sdk = dirname(fileURLToPath(import.meta.resolve('bridrail-fintech/browser')));
for (const name of ['browser', 'errors', 'money', 'paid'])
  cpSync(`${sdk}/${name}.js`, `../__PUBLIC_DIR__/bridrail/sdk/${name}.js`);
console.log('Copied to __PUBLIC_DIR__/bridrail');
