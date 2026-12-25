import 'server-only';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

/** One JSON file that stands in for a table of your database. Changes run one after another, so none is lost. */
export function table<Row>(name: string) {
  const file = `.data/${name}.json`;
  let queue: Promise<unknown> = Promise.resolve();
  const read = async (): Promise<Record<string, Row>> => JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
  return {
    all: read,
    find: async (id: string): Promise<Row | undefined> => { await queue; const rows = await read(); return Object.hasOwn(rows, id) ? rows[id] : undefined; },
    change<T>(work: (rows: Record<string, Row>) => T): Promise<T> {
      const next = queue.then(async () => {
        const rows = await read();
        const result = work(rows);
        await mkdir('.data', { recursive: true });
        await writeFile(`${file}.new`, JSON.stringify(rows, null, 1));
        await rename(`${file}.new`, file);
        return result;
      });
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
