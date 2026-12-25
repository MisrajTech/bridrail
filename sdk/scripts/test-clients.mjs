// Runs the shared scenario of every client against one real gateway with the offline mock provider.
//   node scripts/test-clients.mjs            all that this machine has the tools for
//   node scripts/test-clients.mjs python go  only these, and it is an error if their tools are missing
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread } from 'node:worker_threads';

const operator = 'client-test-operator-key';
const agent = 'client-test-agent-key-0001';
if (!isMainThread) {
  // In a thread of its own, because the tests below block this one.
  const { createHash } = await import('node:crypto');
  const { parentPort } = await import('node:worker_threads');
  const { Payments } = await import('../src/client.ts');
  const { createGateway } = await import('../src/gateway/server.ts');
  const policy = { grants: [{ id: 'agent', keyHash: createHash('sha256').update(agent).digest('hex'), allow: ['create_payment'], limits: { SAR: { perTransaction: 1000, perDay: 1000, countPerDay: 5 } } }] };
  const gateway = createGateway({ payments: new Payments({ provider: 'mock' }), apiKey: operator, policy, audit: { append: async () => {} } });
  gateway.listen(0, '127.0.0.1', () => parentPort.postMessage(gateway.address().port));
} else {
  const java = new URL('../clients/java/', import.meta.url);
  const javaFiles = readdirSync(java, { recursive: true }).map(String).filter((file) => file.startsWith('src') && file.endsWith('.java'));
  const clients = {
    python: { needs: 'python3', run: [['python3', ['-m', 'pytest', '-q']]], env: { PYTHONPATH: 'src:.' } },
    go: { needs: 'go', run: [['go', ['vet', './...']], ['go', ['test', '-count=1', './...']]] },
    rust: { needs: 'cargo', run: [['cargo', ['clippy', '--all-targets', '-q', '--', '-D', 'warnings']], ['cargo', ['test', '-q']]] },
    php: { needs: 'php', run: [['php', ['tests/run.php']]] },
    java: { needs: 'javac', run: [['javac', ['--release', '17', '-Xlint:all', '-Werror', '-d', 'target/check', ...javaFiles]], ['java', ['-cp', 'target/check', 'com.brdgpay.bridrail.ClientTest']]] },
    ruby: { needs: 'ruby', run: [['ruby', ['-Ilib', 'test/client_test.rb']]] },
  };
  const wanted = process.argv.slice(2);
  const worker = new Worker(new URL(import.meta.url));
  const port = await new Promise((resolve, reject) => worker.once('message', resolve).once('error', reject));
  let failed = false;
  for (const [name, { needs, run, env = {} }] of Object.entries(clients)) {
    if (wanted.length > 0 && !wanted.includes(name)) continue;
    if (spawnSync(needs, ['--version']).error) {
      console.log(`${wanted.length > 0 ? 'FAIL' : 'skip'} ${name}: ${needs} is not installed`);
      failed ||= wanted.length > 0;
      continue;
    }
    for (const [command, args] of run) {
      const started = performance.now();
      const { status, stdout, stderr } = spawnSync(command, args, { cwd: fileURLToPath(new URL(`../clients/${name}`, import.meta.url)), encoding: 'utf8', env: { ...process.env, ...env, BRIDRAIL_URL: `http://127.0.0.1:${port}`, BRIDRAIL_KEY: operator, BRIDRAIL_AGENT_KEY: agent, BRIDRAIL_RUN: `run${Date.now()}` } });
      console.log(`${status === 0 ? 'ok  ' : 'FAIL'} ${name}: ${command} ${args.join(' ')} (${Math.round(performance.now() - started)} ms)`);
      if (status !== 0) { failed = true; console.log(stdout, stderr); break; }
    }
  }
  await worker.terminate();
  process.exitCode = failed ? 1 : 0;
}
