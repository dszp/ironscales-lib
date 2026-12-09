#!/usr/bin/env node
// Leak check: refuses commits and pushes that carry client data into this public repository.
//
// It holds no client data itself. The deny list (client names, domains, emails, allow-list
// values) is built from a local snapshot into a file OUTSIDE the repository; this script only
// reads it. Hits are reported by file, line and rule, never by the matched text, so the check's
// own output can't leak what it found.
//
//   node tools/leak-check.mjs build-denylist <snapshot-dir>   write the deny list (mode 0600)
//   node tools/leak-check.mjs staged                          scan the staged diff (pre-commit)
//   node tools/leak-check.mjs message <file>                  scan a commit message (commit-msg)
//   node tools/leak-check.mjs pre-push                        scan commits about to be pushed (stdin as git gives it)
//   node tools/leak-check.mjs history                         scan every commit on every branch
//   node tools/leak-check.mjs tree                            scan every tracked file at HEAD (prepublishOnly)
//
// A line containing `leak-check:ignore-pattern` skips the pattern rules (email, IP, JWT, secret reference)
// for test fixtures. Deny-list terms are still caught on that line.
//
// Environment: IRONSCALES_LEAK_DIR overrides the deny-list directory
// (default ~/.config/ironscales-lib). Without a deny list the check fails closed; set
// LEAK_CHECK_NO_DENYLIST=1 to run only the pattern rules (for a clone with no client data).
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- rules (pure, tested)

/** Email domains that may appear: fictional test domains, vendors, and attribution addresses. */
const ALLOWED_EMAIL_DOMAIN = /(^|\.)(example\.(com|org|net)|[a-z0-9-]+\.example|example|test|invalid|localhost|users\.noreply\.github\.com|anthropic\.com|ironscales\.com)$/i;
/** Paths that hold client data in a working copy and must never be committed. */
const FORBIDDEN_PATH = /(^|\/)(out|spikes|\.agents)\/|(^|\/)\.env($|\.(?!example$))/;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A term matches as a whole word when it's short, a number, or a single word; else as a substring. */
function termPattern(term) {
  const t = escape(term);
  return term.length < 8 || /^\d+$/.test(term) || /^\w+$/.test(term) ? `(?<![\\w])${t}(?![\\w])` : t;
}

export function compileRules({ deny = [], allow = [] } = {}) {
  const allowRe = allow.length ? new RegExp(allow.map(escape).join('|'), 'gi') : null;
  const terms = [...new Set(deny.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  // Chunked so one huge alternation can't hit regex limits.
  const denyRes = [];
  for (let i = 0; i < terms.length; i += 200) denyRes.push(new RegExp(terms.slice(i, i + 200).map(termPattern).join('|'), 'gi'));
  return { allowRe, denyRes };
}

function isAllowedIp(a, b) {
  return a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** Every hit in one text: rule, 1-based line and column. Never includes the matched text. */
export function scanText(text, rules) {
  const out = [];
  const lines = String(text).split('\n');
  lines.forEach((raw, i) => {
    const line = rules.allowRe ? raw.replace(rules.allowRe, (m) => ' '.repeat(m.length)) : raw;
    const add = (rule, index) => out.push({ rule, line: i + 1, column: index + 1 });
    for (const re of rules.denyRes) for (const m of line.matchAll(re)) add('deny', m.index);
    // A test fixture may need a fake email, IP or token; it never needs a real client's name.
    if (line.includes('leak-check:ignore-pattern')) return;
    for (const m of line.matchAll(/(?<![\w@/.-])[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g)) {
      if (!ALLOWED_EMAIL_DOMAIN.test(m[1])) add('email', m.index);
    }
    for (const m of line.matchAll(/(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g)) {
      const [a, b, c] = [1, 2, 3].map((k) => Number(m[k]));
      const doc = (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
      if ([a, b, c, Number(m[4])].every((n) => n <= 255) && !doc && !isAllowedIp(a, b)) add('ip', m.index);
    }
    for (const m of line.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./g)) add('jwt', m.index);
    // A secret-manager reference whose vault and item are opaque IDs: scheme://<26 chars>/<26 chars>.
    for (const m of line.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[a-z0-9]{26}\/[a-z0-9]{26}\b/g)) add('secret-ref', m.index);
  });
  return out;
}

export function scanPath(path) {
  return FORBIDDEN_PATH.test(path);
}

/** Deny-list terms from snapshot company files ({ id, name, areas }). */
export function buildDenylist(companies) {
  const terms = new Set();
  const add = (v) => { if (typeof v === 'string' && v.trim().length >= 3) terms.add(v.trim()); };
  for (const c of companies) {
    add(c.name);
    if (String(c.id).length >= 5) terms.add(String(c.id));
    const a = c.areas ?? {};
    const co = a.company ?? {};
    add(co.name); add(co.domain); add(co.ownerEmail); add(co.ownerName);
    for (const area of ['incidentAlerts', 'challengedAlerts']) for (const r of a[area]?.recipients ?? []) add(r);
    for (const r of a.campaignReportRecipients ?? []) { add(r.email); add(r.full_name); }
    for (const e of a.allowList?.entries ?? []) add(String(e.value ?? ''));
    add(a.email911?.email);
  }
  return [...terms].sort();
}

// ---------------------------------------------------------------- git plumbing

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const ZERO = /^0+$/;

/** Added lines of a unified diff, grouped by file, with their new-file line numbers. */
function addedLines(diff) {
  const files = new Map();
  let file = null;
  let lineNo = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); if (file !== '/dev/null' && !files.has(file)) files.set(file, []); continue; }
    if (l.startsWith('@@')) { lineNo = Number(/\+(\d+)/.exec(l)?.[1] ?? 0); continue; }
    if (file && l.startsWith('+') && !l.startsWith('+++')) { files.get(file)?.push([lineNo, l.slice(1)]); lineNo++; }
  }
  return files;
}

function scanDiff(label, diff, rules, report) {
  for (const [file, lines] of addedLines(diff)) {
    if (scanPath(file)) report(`${label}${file}`, 'path');
    const text = lines.map(([, t]) => t).join('\n');
    for (const h of scanText(text, rules)) report(`${label}${file}:${lines[h.line - 1][0]}:${h.column}`, h.rule);
  }
}

function scanCommit(sha, rules, report) {
  const short = sha.slice(0, 7);
  const meta = git('show', '-s', '--format=%an <%ae>%n%cn <%ce>%n%B', sha);
  for (const h of scanText(meta, rules)) report(`${short} message/author line ${h.line}`, h.rule);
  scanDiff(`${short} `, git('show', '--format=', '--no-color', '--no-ext-diff', '-U0', '--root', '-m', '--first-parent', sha), rules, report);
}

// ---------------------------------------------------------------- CLI

function leakDir() {
  return process.env.IRONSCALES_LEAK_DIR ?? join(homedir(), '.config', 'ironscales-lib');
}

function loadRules() {
  const dir = leakDir();
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')) : null);
  const deny = read('leak-denylist.txt');
  if (!deny && process.env.LEAK_CHECK_NO_DENYLIST !== '1') {
    console.error(`leak-check: no deny list at ${join(dir, 'leak-denylist.txt')}. Build one with`);
    console.error('  node tools/leak-check.mjs build-denylist <snapshot-dir>');
    console.error('or set LEAK_CHECK_NO_DENYLIST=1 to run only the pattern rules.');
    process.exit(2);
  }
  return compileRules({ deny: deny ?? [], allow: read('leak-allow.txt') ?? [] });
}

function main(argv) {
  const [cmd, arg] = argv;
  if (cmd === 'build-denylist') {
    if (!arg) { console.error('usage: leak-check.mjs build-denylist <snapshot-dir>'); return 2; }
    const companies = readdirSync(arg).filter((f) => /^\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(arg, f), 'utf8')));
    const dir = leakDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, 'leak-denylist.txt');
    // Merge with an existing list: a company removed from a later snapshot stays denied.
    const old = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')) : [];
    const terms = [...new Set([...old, ...buildDenylist(companies)])].sort();
    writeFileSync(file, `# ironscales-lib leak deny list. Client data: never commit.\n${terms.join('\n')}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
    const allow = join(dir, 'leak-allow.txt');
    if (!existsSync(allow)) writeFileSync(allow, '# Terms that may appear even though a client snapshot contains them (for example, the repository owner).\n', { mode: 0o600 });
    console.log(`leak-check: ${terms.length} terms in ${file}`);
    return 0;
  }

  const rules = loadRules();
  const hits = [];
  const report = (where, rule) => hits.push(`${where} [${rule}]`);
  if (cmd === 'staged') {
    scanDiff('', git('diff', '--cached', '--no-color', '--no-ext-diff', '-U0'), rules, report);
  } else if (cmd === 'message') {
    for (const h of scanText(readFileSync(arg, 'utf8').split('\n').filter((l) => !l.startsWith('#')).join('\n'), rules)) report(`commit message line ${h.line}`, h.rule);
  } else if (cmd === 'pre-push') {
    const input = readFileSync(0, 'utf8');
    for (const line of input.split('\n').filter(Boolean)) {
      const [, localSha, , remoteSha] = line.split(' ');
      if (ZERO.test(localSha)) continue; // branch deletion
      const range = ZERO.test(remoteSha) ? [localSha, '--not', '--remotes'] : [`${remoteSha}..${localSha}`];
      for (const sha of git('rev-list', ...range).split('\n').filter(Boolean)) scanCommit(sha, rules, report);
    }
  } else if (cmd === 'history') {
    for (const sha of git('rev-list', '--all').split('\n').filter(Boolean)) scanCommit(sha, rules, report);
  } else if (cmd === 'tree') {
    for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
      if (scanPath(file)) report(file, 'path');
      if (!existsSync(file)) continue;
      for (const h of scanText(readFileSync(file, 'utf8'), rules)) report(`${file}:${h.line}:${h.column}`, h.rule);
    }
  } else {
    console.error('usage: leak-check.mjs build-denylist <dir> | staged | message <file> | pre-push | history | tree');
    return 2;
  }
  const unique = [...new Set(hits)];
  if (unique.length) {
    console.error(`leak-check: ${unique.length} possible leak(s). Matched text is not shown; open each location:`);
    for (const h of unique.slice(0, 50)) console.error(`  ${h}`);
    if (unique.length > 50) console.error(`  ... and ${unique.length - 50} more`);
    console.error('Remove the data, or add a false positive to leak-allow.txt in the deny-list directory.');
    return 1;
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
