// A picture of a preview, taken with a browser that is on this computer already. None is ever downloaded.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PLACES: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge'],
  win32: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'],
};
/** `BRIDRAIL_CHROME` names another one, or is empty to have none. Read at once, because the environment is emptied afterwards. */
const own = process.env['BRIDRAIL_CHROME'];
export const browser = (): string | undefined => (own === undefined ? PLACES[process.platform]?.find((path) => existsSync(path)) : existsSync(own) ? own : undefined);

export async function picture(page: string, { width, height, lang, chrome = browser() }: { width: number; height: number; lang?: string | undefined; chrome?: string | undefined }): Promise<Buffer | undefined> {
  if (!chrome) return undefined;
  const place = mkdtempSync(join(tmpdir(), 'bridrail-'));
  const out = join(place, 'page.png');
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio',
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), `--user-data-dir=${join(place, 'profile')}`, `--window-size=${width},${height}`, '--virtual-time-budget=4000', `--screenshot=${out}`, `${pathToFileURL(page).href}${lang ? `?lang=${lang}` : ''}`,
  ];
  try {
    await new Promise<void>((done) => {
      const child = spawn(chrome, args, { stdio: 'ignore', shell: false, timeout: 30_000, killSignal: 'SIGKILL' });
      child.once('error', () => done());
      child.once('exit', () => done());
    });
    return existsSync(out) ? readFileSync(out) : undefined;
  } finally { rmSync(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
