// Starts a test gateway, runs a command with its address in the environment, and stops the gateway again:
//   node testing/run.mjs [--provider tap] -- php shared/php/tests/run.php
import { spawn } from 'node:child_process';
import { startTestGateway } from './gateway.mjs';

const split = process.argv.indexOf('--');
const own = process.argv.slice(2, split);
const [command, ...args] = process.argv.slice(split + 1);
const provider = own.includes('--provider') ? own[own.indexOf('--provider') + 1] : undefined;
const gateway = await startTestGateway(provider ? { provider } : {});
const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, BRIDRAIL_URL: gateway.url, BRIDRAIL_KEY: gateway.key, WEBHOOK_FORWARD_SECRET: gateway.secret } });
const code = await new Promise((done) => { child.once('error', (error) => { console.error(error.message); done(1); }); child.once('exit', (status) => done(status ?? 1)); });
await gateway.close();
process.exit(code);
