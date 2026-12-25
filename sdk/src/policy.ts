import { createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { operations, isOperation, operationNames, type OperationName, type Stage } from './contract.ts';
import { PaymentError } from './errors.ts';
import { assertValid, type Schema } from './schema.ts';
import { canonicalJson, sameSecret, sha256Hex, type Json } from './util.ts';

/** In minor units. "Day" is the UTC day, counted for each operation on its own. */
export interface Limit {
  perTransaction: number;
  perDay: number;
  countPerDay: number;
}

/** What one agent, service or person may do. Anything not granted is refused. */
export interface Grant {
  id: string;
  /** SHA-256 of its gateway key. `bridrail-fintech grant-key` makes a pair. */
  keyHash?: string;
  /** Stages (`discover`, `simulate`, `read`) and, one by one, operations that move money. */
  allow: string[];
  /** All configured providers when left out. */
  providers?: string[];
  /** Limits the grant to payments whose reference starts with this. */
  referencePrefix?: string;
  /** By currency. A currency that is not listed cannot be used. */
  limits?: Record<string, Limit>;
  /** By currency: above this amount a person has to approve. 0 means every time. */
  approvalAbove?: Record<string, number>;
  /** Real money needs saying so. */
  production?: boolean;
  /** ISO 8601. */
  expiresAt?: string;
}

export interface Policy {
  grants: Grant[];
  /** People who may approve, by the public half of a key only they hold. */
  approvers?: { name: string; publicKey: string }[];
}

const minor: Schema = { type: 'integer', minimum: 0 };
const byCurrency = (value: Schema): Schema => ({ type: 'object', additionalProperties: value });
export const policySchema: Schema = {
  type: 'object', additionalProperties: false, required: ['grants'],
  description: 'Who may do what through the gateway, the MCP server and the command line.',
  properties: {
    grants: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['id', 'allow'],
      properties: {
        id: { type: 'string', pattern: '^[a-z0-9-]{1,60}$', description: 'Appears in the audit log.' },
        keyHash: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'SHA-256 of the gateway key. Made by `bridrail-fintech grant-key`.' },
        allow: { type: 'array', items: { type: 'string', enum: ['discover', 'simulate', 'read', ...operationNames] }, description: 'Stages, and one by one the operations that move money.' },
        providers: { type: 'array', items: { type: 'string' }, description: 'All configured providers when left out.' },
        referencePrefix: { type: 'string', minLength: 1, description: 'Only payments whose reference starts with this.' },
        limits: { ...byCurrency({ type: 'object', additionalProperties: false, required: ['perTransaction', 'perDay', 'countPerDay'], properties: { perTransaction: minor, perDay: minor, countPerDay: minor } }), description: 'By currency, in minor units. A currency that is not listed cannot be used.' },
        approvalAbove: { ...byCurrency(minor), description: 'By currency: above this amount a person has to approve. 0 means every time.' },
        production: { type: 'boolean', description: 'Allows real money. Default false.' },
        expiresAt: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T', description: 'ISO 8601.' },
      },
    } },
    approvers: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'publicKey'], properties: { name: { type: 'string', minLength: 1 }, publicKey: { type: 'string', minLength: 1, description: 'Made by `bridrail-fintech approval-key`.' } } } },
  },
};

/** The owner of the credentials: a person at the command line, or a backend with the gateway's own key. */
export const OPERATOR: Grant = Object.freeze({ id: 'operator', allow: ['discover', 'simulate', 'read', ...operationNames], production: true });
/** What an agent gets when nobody has granted it anything. */
export const OBSERVER: Grant = Object.freeze({ id: 'observer', allow: ['discover', 'simulate'] });

export function parsePolicy(value: unknown): Policy {
  assertValid(policySchema, value, 'configuration_error', 'Policy: ');
  const policy = value as Policy;
  const fail = (message: string) => new PaymentError('configuration_error', `Policy: ${message}`);
  const ids = new Set<string>([OPERATOR.id, OBSERVER.id]);
  for (const grant of policy.grants) {
    if (ids.has(grant.id)) throw fail(`the grant id "${grant.id}" is taken`);
    ids.add(grant.id);
    const unlimited = grant.allow.filter((name) => isOperation(name) && needsLimit(name));
    if (unlimited.length > 0 && Object.keys(grant.limits ?? {}).length === 0) throw fail(`${grant.id} may ${unlimited.join(', ')} but has no limits`);
    if (grant.approvalAbove && !policy.approvers?.length) throw fail(`${grant.id} needs approvals but there are no approvers`);
    if (grant.expiresAt && Number.isNaN(Date.parse(grant.expiresAt))) throw fail(`${grant.id}: expiresAt is not a date`);
  }
  for (const approver of policy.approvers ?? []) publicKey(approver.publicKey);
  return policy;
}

/** Everything that executes. That includes a void: on a payment that is not settled yet, it gives the money back. */
export function needsLimit(operation: OperationName): boolean {
  return operations[operation].stage === 'execute';
}

export function mayUse(grant: Grant, operation: OperationName): boolean {
  const { stage } = operations[operation];
  return grant.allow.includes(operation) || (stage !== 'execute' && grant.allow.includes(stage satisfies Stage));
}

export function grantForKey(policy: Policy | undefined, key: string): Grant | undefined {
  const hash = sha256Hex(key);
  return policy?.grants.find((grant) => sameSecret(grant.keyHash, hash));
}

export function createGrantKey(): { key: string; keyHash: string } {
  const key = `fr_${randomBytes(32).toString('base64url')}`;
  return { key, keyHash: sha256Hex(key) };
}

/** Everything a person approves. All of it is signed, so nothing can be changed afterwards. */
export interface ApprovalSubject {
  caller: string;
  operation: OperationName;
  environment: string;
  /** With the idempotency record, this makes an approval good for one execution. */
  key: string;
  amount?: number | undefined;
  currency?: string | undefined;
  input: Json;
}

const DOMAIN = 'bridrail-fintech approval v1\n';
export const APPROVAL_LIFETIME_MS = 60 * 60 * 1000;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const decode = (text: string): Json => JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Json;
const signed = (subject: ApprovalSubject, expiresAt: number) => Buffer.from(`${DOMAIN}${expiresAt}\n${sha256Hex(canonicalJson(subject))}`, 'utf8');

export function encodeApprovalRequest(subject: ApprovalSubject): string {
  return encode(subject);
}

export function decodeApprovalRequest(code: string): ApprovalSubject {
  try {
    const subject = decode(code.trim());
    if (typeof subject['operation'] === 'string' && isOperation(subject['operation'])) return subject as ApprovalSubject;
  } catch { /* reported below */ }
  throw new PaymentError('invalid_request', 'This is not an approval request');
}

/** Run by a person, on a machine the agent cannot use. */
export function signApproval(subject: ApprovalSubject, privateKey: string | KeyObject, now = Date.now(), lifetimeMs = 15 * 60 * 1000): string {
  const expiresAt = now + Math.min(lifetimeMs, APPROVAL_LIFETIME_MS);
  return `${encode({ expiresAt })}.${sign(null, signed(subject, expiresAt), privateKey).toString('base64url')}`;
}

/** The approver's name, or an error that says why the token does not count. */
export function checkApproval(token: string, subject: ApprovalSubject, approvers: Policy['approvers'], now: number): string {
  const refuse = (message: string) => new PaymentError('approval_required', message, { approvalRequest: encodeApprovalRequest(subject) });
  let expiresAt: unknown;
  const [head = '', signature = ''] = token.split('.');
  try { expiresAt = decode(head)['expiresAt']; } catch { throw refuse('This is not an approval token'); }
  if (typeof expiresAt !== 'number' || expiresAt > now + APPROVAL_LIFETIME_MS) throw refuse('This is not an approval token');
  if (expiresAt <= now) throw refuse('This approval has expired');
  const bytes = signed(subject, expiresAt);
  const approver = approvers?.find(({ publicKey: key }) => verify(null, bytes, publicKey(key), Buffer.from(signature, 'base64url')));
  if (!approver) throw refuse('This approval is for a different request, or not from an approver');
  return approver.name;
}

export function createApprovalKey(): { privateKey: string; publicKey: string } {
  const pair = generateKeyPairSync('ed25519');
  return { privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
}

function publicKey(base64: string): KeyObject {
  try {
    const key = createPublicKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType === 'ed25519') return key;
  } catch { /* reported below */ }
  throw new PaymentError('configuration_error', 'Policy: an approver\'s publicKey is not an Ed25519 key made by `bridrail-fintech approval-key`');
}
