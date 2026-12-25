import { PaymentError } from './errors.ts';
import { isObject } from './util.ts';

/** The part of JSON Schema 2020-12 that the contract uses. `validate` enforces all of it. */
export interface Schema {
  type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  description?: string;
  properties?: Readonly<Record<string, Schema>>;
  required?: readonly string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  maxItems?: number;
  enum?: readonly string[];
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}

export interface Issue {
  path: string;
  message: string;
}

export function validate(schema: Schema, value: unknown, path = ''): Issue[] {
  const bad = (message: string): Issue[] => [{ path: path || '(input)', message }];
  switch (schema.type) {
    case 'object': {
      if (!isObject(value)) return bad('must be an object');
      const issues: Issue[] = [];
      const at = (name: string) => (path ? `${path}.${name}` : name);
      for (const name of schema.required ?? []) if (value[name] === undefined) issues.push({ path: at(name), message: 'is required' });
      for (const [name, item] of Object.entries(value)) {
        const property = Object.hasOwn(schema.properties ?? {}, name) ? schema.properties![name] : schema.additionalProperties;
        if (property === false) issues.push({ path: at(name), message: `is not known here. Known: ${Object.keys(schema.properties ?? {}).join(', ') || 'nothing'}` });
        else if (isObject(property) && item !== undefined) issues.push(...validate(property, item, at(name)));
      }
      return issues;
    }
    case 'array':
      if (!Array.isArray(value)) return bad('must be a list');
      if (value.length > (schema.maxItems ?? Infinity)) return bad(`must have at most ${schema.maxItems} entries`);
      return value.flatMap((item, index) => (schema.items ? validate(schema.items, item, `${path}[${index}]`) : []));
    case 'string':
      if (typeof value !== 'string') return bad('must be text');
      if (schema.enum && !schema.enum.includes(value)) return bad(`must be one of ${schema.enum.join(', ')}`);
      if (value.length < (schema.minLength ?? 0)) return bad('must not be empty');
      if (value.length > (schema.maxLength ?? Infinity)) return bad(`must have at most ${schema.maxLength} characters`);
      return schema.pattern && !new RegExp(schema.pattern, 'u').test(value) ? bad(`must match ${schema.pattern}`) : [];
    case 'integer':
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return bad('must be a number');
      if (schema.type === 'integer' && !Number.isSafeInteger(value)) return bad('must be a whole number');
      if (value < (schema.minimum ?? -Infinity)) return bad(`must be at least ${schema.minimum}`);
      return value > (schema.maximum ?? Infinity) ? bad(`must be at most ${schema.maximum}`) : [];
    case 'boolean':
      return typeof value === 'boolean' ? [] : bad('must be true or false');
    default:
      return [];
  }
}

export function assertValid(schema: Schema, value: unknown, code: 'invalid_request' | 'configuration_error' = 'invalid_request', what = ''): void {
  const issues = validate(schema, value);
  if (issues.length === 0) return;
  const required = issues.filter((issue) => issue.message === 'is required').map((issue) => issue.path);
  throw new PaymentError(code, what + issues.map(({ path, message }) => `${path} ${message}`).join('; '), required.length > 0 ? { missing: required } : {});
}
