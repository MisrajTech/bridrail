// What a project is made with, from the files that say so. It reads names and versions, and never an .env file.
import type { Front, Server } from './builder.ts';
import type { Project } from './project.ts';

export interface Detected {
  empty: boolean;
  front?: Front;
  server?: Server;
  typescript?: boolean;
  /** The files that say so. */
  evidence: string[];
  /** Files that may hold the brand's colours. */
  styles: string[];
  bridrail: { design: boolean; packages: string[] };
}

const FRONTS: [string, Front][] = [['next', 'next'], ['nuxt', 'nuxt'], ['@angular/core', 'angular'], ['svelte', 'svelte'], ['vue', 'vue'], ['react', 'react']];
const SERVERS: [string, Server][] = [['next', 'next'], ['@nestjs/core', 'nest'], ['fastify', 'fastify'], ['hono', 'hono'], ['express', 'express']];
const STYLES = ['app/globals.css', 'src/app/globals.css', 'styles/globals.css', 'src/styles/globals.css', 'src/index.css', 'src/app.css', 'src/style.css', 'src/styles.css', 'app/assets/css/main.css', 'assets/css/main.css', 'resources/css/app.css', 'app/assets/stylesheets/application.css', 'public/style.css', 'public/css/style.css', 'static/css/style.css', 'src/main/resources/static/css/style.css', 'tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.mjs', 'tailwind.config.cjs'];

export function detect(project: Project): Detected {
  const evidence: string[] = [];
  /** A directory that is a link to somewhere else is common, and is simply not looked at. */
  const has = (path: string): boolean => { try { return project.has(path); } catch { return false; } };
  const text = (path: string): string => { const found = has(path) ? project.read(path) : undefined; if (found !== undefined) evidence.push(path); return found ?? ''; };
  let names: string[] = [];
  let front: Front | undefined;
  let server: Server | undefined;
  for (const path of ['package.json', 'web/package.json', 'server/package.json']) {
    try {
      const { dependencies = {}, devDependencies = {} } = JSON.parse(text(path) || '{}') as Record<string, Record<string, string>>;
      const here = Object.keys({ ...dependencies, ...devDependencies });
      names = [...names, ...here];
      if (path !== 'server/package.json') front ??= FRONTS.find(([name]) => here.includes(name))?.[1];
      if (path !== 'web/package.json') server ??= SERVERS.find(([name]) => here.includes(name))?.[1];
    } catch { /* Somebody is in the middle of editing it. */ }
  }
  if (/"laravel\/framework"/.test(text('composer.json'))) server = 'laravel';
  else if (/^\s*gem\s+["']rails["']/m.test(text('Gemfile'))) server = 'rails';
  else if (/spring-boot/.test(text('pom.xml') + text('build.gradle') + text('build.gradle.kts'))) server = 'spring';
  else if (text('go.mod')) server = 'go';
  else {
    const python = text('pyproject.toml') + text('requirements.txt') + text('Pipfile');
    if (/\bdjango\b/i.test(python) || has('manage.py')) server = 'django';
    else if (/\bfastapi\b/i.test(python)) server = 'fastapi';
  }
  const typescript = has('tsconfig.json') || names.includes('typescript') ? true : names.length > 0 ? false : undefined;
  return {
    empty: evidence.length === 0, ...(front ? { front } : {}), ...(server ? { server } : {}), ...(typescript === undefined ? {} : { typescript }), evidence,
    styles: STYLES.filter((path) => has(path)), bridrail: { design: has('bridrail.design.json'), packages: names.filter((name) => name.startsWith('bridrail-')) },
  };
}
