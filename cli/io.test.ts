import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSnapshot, writeSnapshot } from './io.js';
import type { Snapshot } from '../src/index.js';

const SNAP: Snapshot = {
  version: 1,
  takenAt: '2030-01-02T03:04:05.000Z',
  companies: [
    { id: 10001, name: 'Acme', areas: { features: { ato: true } } },
    { id: 10002, name: 'Acme Division 1', areas: { accountTakeover: { sensitivity: 2 } } },
  ],
  failures: [{ companyId: 10002, area: 'features', status: 403, message: 'IRONSCALES API 403 on /company/10002/features/' }],
};

async function tmp() { return mkdtemp(join(tmpdir(), 'irs-io-')); }

describe('snapshot files', () => {
  it('writes files 0600 in a 0700 directory named for the time taken', async () => {
    const root = await tmp();
    const dir = await writeSnapshot(root, SNAP);
    expect(dir).toBe(join(root, '20300102-030405'));
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    const files = (await readdir(dir)).sort();
    expect(files).toEqual(['10001.json', '10002.json', 'index.json']);
    for (const f of files) expect((await stat(join(dir, f))).mode & 0o777).toBe(0o600);
  });

  it('round-trips a snapshot', async () => {
    const dir = await writeSnapshot(await tmp(), SNAP);
    expect(await readSnapshot(dir)).toEqual(SNAP);
  });

  it('refuses to overwrite an existing snapshot dir', async () => {
    const root = await tmp();
    await writeSnapshot(root, SNAP);
    await expect(writeSnapshot(root, SNAP)).rejects.toThrow(/already exists/);
  });

  it('rejects a directory that is not a snapshot', async () => {
    await expect(readSnapshot(await tmp())).rejects.toThrow(/not a snapshot/);
  });
});
