/**
 * Snapshot files on disk. A snapshot holds client data, so its directory is 0700 and every file
 * 0600, and an existing snapshot is never overwritten.
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CompanySnapshot, Snapshot } from '../src/index.js';

interface IndexFile {
  version: 1;
  takenAt: string;
  companies: { id: number; name: string }[];
  failures: Snapshot['failures'];
}

function dirName(takenAt: string): string {
  // 2030-01-02T03:04:05.000Z -> 20300102-030405 (UTC)
  return takenAt.slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
}

/** Writes `<root>/<YYYYMMDD-HHMMSS>/index.json` plus `<id>.json` per company. Returns the directory. */
export async function writeSnapshot(root: string, snap: Snapshot): Promise<string> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const dir = join(root, dirName(snap.takenAt));
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`snapshot directory ${dir} already exists`);
    throw e;
  }
  await chmod(dir, 0o700); // mkdir's mode is filtered by the umask
  const put = async (name: string, data: unknown) => {
    const p = join(dir, name);
    await writeFile(p, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await chmod(p, 0o600);
  };
  const index: IndexFile = {
    version: 1,
    takenAt: snap.takenAt,
    companies: snap.companies.map((c) => ({ id: c.id, name: c.name })),
    failures: snap.failures,
  };
  await put('index.json', index);
  for (const c of snap.companies) await put(`${c.id}.json`, c);
  return dir;
}

export async function readSnapshot(dir: string): Promise<Snapshot> {
  let index: IndexFile;
  try {
    index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')) as IndexFile;
  } catch {
    throw new Error(`${dir} is not a snapshot (no readable index.json)`);
  }
  if (index.version !== 1) throw new Error(`${dir}: unsupported snapshot version ${String(index.version)}`);
  const companies: CompanySnapshot[] = [];
  for (const c of index.companies) {
    companies.push(JSON.parse(await readFile(join(dir, `${c.id}.json`), 'utf8')) as CompanySnapshot);
  }
  return { version: 1, takenAt: index.takenAt, companies, failures: index.failures };
}
