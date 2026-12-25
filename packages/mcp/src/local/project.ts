// The one directory this server may touch, and the rules for it. Every path goes through `inside`, and everything that is
// written goes through `write`.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { Problem } from '../problem.ts';

const MANIFEST = '.bridrail/files.json';
const LARGEST = 2 * 1024 * 1024;
export const hash = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

export class Project {
  readonly root: string;

  /** `root` is where the agent was started, or what the person wrote into its settings. A tool call cannot change it. */
  constructor(root: string) {
    let real: string;
    try { real = realpathSync(resolve(root)); } catch { throw new Problem('no_project', 'The project directory does not exist.', 'Start the server in your project, or give its settings `--root` and the path.'); }
    if (real === parse(real).root || real === realpathSync(homedir()) || !statSync(real).isDirectory()) throw new Problem('no_project', 'This server needs a project directory, not the whole computer or the home directory.', 'Open the project in your agent, or put `--root` and its path into the settings of this server.');
    this.root = real;
  }

  /** The absolute path of a file in the project. Refuses anything that leaves it, also over a symbolic link. */
  inside(path: string): string {
    const refuse = (): never => { throw new Problem('outside_project', 'This path is not inside the project.', 'Use a relative path below the project directory, without "..".'); };
    if (path.length === 0 || path.length > 400 || isAbsolute(path) || /[\u0000-\u001f\\]|^[a-z]:/i.test(path) || path.split('/').some((part) => part === '..' || part === '')) refuse();
    const full = resolve(this.root, path);
    if (!full.startsWith(this.root + sep)) refuse();
    // The nearest directory that exists has to be a real one of this project.
    let near = dirname(full);
    while (!existsSync(near)) near = dirname(near);
    const real = realpathSync(near);
    if (real !== this.root && !real.startsWith(this.root + sep)) refuse();
    let link = false;
    try { link = lstatSync(full).isSymbolicLink(); } catch { /* It does not exist yet. */ }
    if (link) throw new Problem('symbolic_link', 'This path is a symbolic link, and those are left alone.', 'Replace the link by a file yourself, or use another path.');
    return full;
  }

  has(path: string): boolean { return existsSync(this.inside(path)); }

  /** Text of a file, or undefined when there is none. */
  read(path: string): string | undefined {
    const full = this.inside(path);
    if (!existsSync(full)) return undefined;
    const { size } = statSync(full);
    if (!statSync(full).isFile() || size > LARGEST) throw new Problem('unreadable_file', 'This is not a text file of a normal size.', 'Name another file.');
    return readFileSync(full, 'utf8');
  }

  /** Never `.env`, never Git's own files. Written beside its place and then moved, so that a file is never half there. */
  write(path: string, content: string | Uint8Array): void {
    const name = path.split('/').at(-1)!;
    if ((/^\.env(?:\.|$)/i.test(name) && name !== '.env.example') || /(?:^|\/)(?:\.git|node_modules|\.ssh)(?:\/|$)/i.test(path)) throw new Problem('protected_file', 'This server does not write this file.', 'The person writes .env themselves. Only .env.example, without values, comes from here.');
    const full = this.inside(path);
    mkdirSync(dirname(full), { recursive: true });
    this.inside(path);
    const beside = join(dirname(full), `.${name.slice(0, 40)}.${randomBytes(6).toString('hex')}.tmp`);
    const handle = openSync(beside, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o644);
    try { writeSync(handle, typeof content === 'string' ? Buffer.from(content) : content); } finally { closeSync(handle); }
    try { renameSync(beside, full); } catch (error) { rmSync(beside, { force: true }); throw error; }
  }

  /** What this server wrote last, by path. A file that is something else by now was changed by hand. */
  written(): Record<string, string> {
    try {
      const all: unknown = JSON.parse(this.read(MANIFEST) ?? '{}');
      return typeof all === 'object' && all !== null ? Object.fromEntries(Object.entries(all).filter(([, value]) => typeof value === 'string')) as Record<string, string> : {};
    } catch (error) { if (error instanceof Problem) throw error; return {}; }
  }
  remember(more: Record<string, string>): void { this.write(MANIFEST, `${JSON.stringify({ ...this.written(), ...more }, null, 2)}\n`); }

  relative(full: string): string { return relative(this.root, full).split(sep).join('/'); }
}
