#!/usr/bin/env node
/**
 * ironscales: snapshot every client company's IRONSCALES configuration and compare.
 *
 * The API key comes only from IRONSCALES_API_KEY, so the CLI works the same with a plain export,
 * `op run`, or any other secret broker. It never accepts the key as an argument (argv is visible
 * to every process on the host).
 */
import { parseArgs } from 'node:util';
import { AREAS, IronscalesReadClient, diffSnapshots, drift, gatherSnapshot, type AreaName, type Finding, type Snapshot } from '../src/index.js';
import { failureNote, formatFindings } from './format.js';
import { readSnapshot, writeSnapshot } from './io.js';

const USAGE = `Usage:
  ironscales snapshot [--company <id>]... [--out <dir>]
  ironscales drift <snapshot-dir> --baseline <company-id> [--shared-lists <area,...>] [--all] [--json]
  ironscales diff <before-dir> <after-dir> [--all] [--json]

snapshot needs IRONSCALES_API_KEY in the environment. drift and diff read files only.
drift and diff exit 1 when they report a flagged difference, 0 when there is none.`;

class UsageError extends Error {}

function int(v: string, what: string): number {
  if (!/^\d+$/.test(v)) throw new UsageError(`${what} must be a company id (digits), got "${v}"`);
  return Number(v);
}

function names(...snaps: Snapshot[]): Map<number, string> {
  return new Map(snaps.flatMap((s) => s.companies.map((c) => [c.id, c.name] as [number, string])));
}

function report(findings: Finding[], showAll: boolean, json: boolean, nameMap: Map<number, string>): number {
  const shown = showAll ? findings : findings.filter((f) => f.flagged);
  console.log(json ? JSON.stringify(shown, null, 2) : formatFindings(shown, nameMap));
  const hidden = findings.length - shown.length;
  if (!json && hidden) console.error(`${hidden} unflagged list difference(s) hidden; --all shows them.`);
  return findings.some((f) => f.flagged) ? 1 : 0;
}

async function snapshot(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { company: { type: 'string', multiple: true }, out: { type: 'string', default: 'out' } } });
  const apiKey = process.env.IRONSCALES_API_KEY;
  if (!apiKey) {
    console.error('IRONSCALES_API_KEY is not set');
    return 2;
  }
  const companyIds = values.company?.map((c) => int(c, '--company'));
  const snap = await gatherSnapshot(new IronscalesReadClient({ apiKey }), { companyIds });
  const dir = await writeSnapshot(values.out!, snap);
  console.log(`${snap.companies.length} companies, ${snap.failures.length} failures -> ${dir}`);
  for (const f of snap.failures) console.error(`  failed: company ${f.companyId ?? '-'} ${f.area}: ${f.status} ${f.message}`);
  return snap.failures.some((f) => f.area === 'list' && f.companyId === null) ? 1 : 0;
}

async function driftCmd(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { baseline: { type: 'string' }, 'shared-lists': { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' } },
  });
  if (positionals.length !== 1) throw new UsageError('drift takes exactly one snapshot directory');
  if (!values.baseline) throw new UsageError('drift needs --baseline <company-id>');
  const sharedLists = (values['shared-lists'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const a of sharedLists) {
    if (!(AREAS as readonly string[]).includes(a)) throw new UsageError(`unknown area "${a}" in --shared-lists; areas: ${AREAS.join(', ')}`);
  }
  const snap = await readSnapshot(positionals[0]);
  const findings = drift(snap, int(values.baseline, '--baseline'), { sharedLists: sharedLists as AreaName[] });
  const note = failureNote([snap]);
  if (note) console.error(note);
  return report(findings, !!values.all, !!values.json, names(snap));
}

async function diffCmd(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { all: { type: 'boolean' }, json: { type: 'boolean' } } });
  if (positionals.length !== 2) throw new UsageError('diff takes two snapshot directories: <before> <after>');
  const [before, after] = await Promise.all(positionals.map(readSnapshot));
  const note = failureNote([before, after]);
  if (note) console.error(note);
  return report(diffSnapshots(before, after), !!values.all, !!values.json, names(before, after));
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case 'snapshot': return await snapshot(rest);
      case 'drift': return await driftCmd(rest);
      case 'diff': return await diffCmd(rest);
      case undefined: case '-h': case '--help': case 'help':
        console.log(USAGE);
        return cmd === undefined ? 2 : 0;
      default: throw new UsageError(`unknown command "${cmd}"`);
    }
  } catch (e) {
    if (e instanceof UsageError || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      console.error(`${(e as Error).message}\n\n${USAGE}`);
      return 2;
    }
    console.error((e as Error).message);
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
