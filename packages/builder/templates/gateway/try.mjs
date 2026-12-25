// Runs a command beside a gateway of its own that only knows the practice provider “mock”: no key, no network, no money.
//   node try.mjs <command> [arguments]
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Payments } from 'bridrail-fintech';
import { createGateway } from 'bridrail-fintech/gateway';

const [command, ...args] = process.argv.slice(2);
const apiKey = randomBytes(24).toString('hex');
const gateway = createGateway({ payments: new Payments({ provider: 'mock' }), apiKey });
gateway.listen(0, '127.0.0.1', () => {
  const env = {
    ...process.env,
    BRIDRAIL_URL: `http://127.0.0.1:${gateway.address().port}`,
    BRIDRAIL_KEY: apiKey,
    WEBHOOK_FORWARD_SECRET: randomBytes(24).toString('hex'),
    PAYMENT_ENVIRONMENT: 'sandbox',
    PUBLIC_URL: 'https://shop.example',
  };
  const child = spawn(command, args, { cwd: '..', env, stdio: 'inherit' });
  child.once('error', (error) => {
    console.error(error.message);
    process.exit(1);
  });
  child.once('exit', (code) => {
    gateway.closeAllConnections();
    gateway.close(() => process.exit(code ?? 1));
  });
});
