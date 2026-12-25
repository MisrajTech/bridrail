// `bridrail sandbox`: the practice providers in a terminal, with the settings a shop needs to use them.
// As a whole, so that a bundle for the browser that never starts this does not have to have it.
import * as util from 'node:util';
import { startSimulator, type Simulator } from './simulator.ts';
import { practiceSecrets, World, type WebhookTarget } from './world.ts';

export const sandboxHelp = `bridrail sandbox [options]

  Starts ${World.providers.length} practice payment providers on this computer, with payment pages, webhooks and a dashboard.
  Your shop talks to them as to the real ones. No account, no key of yours, no money.

  --port <n>          Where to listen. 4700 when left out
  --shop <url>        Your shop. Webhooks go to <url>/api/checkout/webhook/<provider>
  --path <path>       Another webhook path, with {provider} in it
  --latency <ms>      Makes every call to a provider this slow
  --webhook-delay <ms>  Sends webhooks this long after the payment
  --copies <n>        Delivers every webhook this often, 1 to 5
  --shuffle           Delivers them out of order
  --forge             Sends a forged one before each genuine one
  --help
`;
/** Runs until it is stopped. `write` prints; both are replaced in tests. */
export async function runSandbox(args: string[] = process.argv.slice(2), write: (text: string) => void = (text) => { process.stdout.write(text); }): Promise<Simulator | undefined> {
  const { values } = util.parseArgs({ args, options: { port: { type: 'string' }, shop: { type: 'string' }, path: { type: 'string' }, latency: { type: 'string' }, 'webhook-delay': { type: 'string' }, copies: { type: 'string' }, shuffle: { type: 'boolean' }, forge: { type: 'boolean' }, help: { type: 'boolean' } } });
  if (values.help) { write(sandboxHelp); return undefined; }
  const number = (name: 'port' | 'latency' | 'webhook-delay' | 'copies', otherwise: number, most: number) => {
    const text = values[name];
    if (text === undefined) return otherwise;
    if (!/^\d+$/.test(text) || Number(text) > most) throw new TypeError(`--${name} must be a whole number up to ${most}`);
    return Number(text);
  };
  const shop = values.shop?.replace(/\/$/, '');
  if (shop !== undefined && !/^https?:\/\/[^\s/]+/.test(shop)) throw new TypeError('--shop must be an address such as http://localhost:3000');
  const path = values.path ?? '/api/checkout/webhook/{provider}';
  const webhooks = Object.fromEntries(World.providers.map(({ id }): [string, WebhookTarget] => [id, { secret: practiceSecrets[id]!, ...(shop ? { url: shop + path.replace('{provider}', id) } : {}) }]));
  const simulator = await startSimulator(number('port', 4700, 65535), { webhooks, settings: { latencyMs: number('latency', 0, 60_000), webhooks: { delayMs: number('webhook-delay', 0, 60_000), copies: number('copies', 1, 5), shuffle: values.shuffle === true, forge: values.forge === true } } });
  write(`Practice providers are running. No money moves here.

  Dashboard   ${simulator.url}
  In code     new Payments({ fetch: simulatorFetch('${simulator.url}') })   from 'bridrail-fintech/testing'
  Webhooks    ${shop ? shop + path : 'to the address in each payment. Add --shop http://localhost:3000 for the others'}

  Webhook secrets for your .env:
${World.providers.filter(({ id }) => !['tap', 'paytabs', 'clickpay'].includes(id)).map(({ id }) => `  ${id === 'tamara' ? 'TAMARA_NOTIFICATION_TOKEN' : `${id.toUpperCase()}_WEBHOOK_SECRET`}=${practiceSecrets[id]}`).join('\n')}

  Ctrl+C stops it, and it forgets everything.
`);
  return simulator;
}
