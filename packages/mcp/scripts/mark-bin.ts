// tsc keeps the first line but not the permission to run the file.
import { chmodSync } from 'node:fs';
chmodSync(new URL('../dist/stdio.js', import.meta.url), 0o755);
