import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool, no types
import { buildDenylist, compileRules, scanText, scanPath } from './leak-check.mjs';

const rules = compileRules({ deny: ['Contoso Widgets', 'contoso.test', 'Bob Example', 'QRZ', '123456'], allow: ['David Szpunar'] });
const hits = (text: string) => scanText(text, rules).map((h: { rule: string }) => h.rule);

describe('scanText', () => {
  it('flags a deny-list term anywhere, case-insensitively', () => {
    expect(hits('// copied from contoso WIDGETS response')).toEqual(['deny']);
    expect(hits('host: mail.CONTOSO.test')).toEqual(['deny']);
  });

  it('matches short terms and numbers as whole words only', () => {
    expect(hits('QRZ settings')).toEqual(['deny']);
    expect(hits('aqrzward and QRZX')).toEqual([]);
    expect(hits('company 123456 drifted')).toEqual(['deny']);
    expect(hits('id 1234567')).toEqual([]);
  });

  it('flags an email address outside the allowed domains', () => {
    expect(hits('alerts to jane@realclient.com')).toEqual(['email']); // leak-check:ignore-pattern
    for (const ok of ['a@example.com', 'b@acme.example', 'reports@sub.acme.example', 'noreply@anthropic.com',
      '12345+someone@users.noreply.github.com', 'training@ironscales.com', 'x@example.org']) expect(hits(ok), ok).toEqual([]);
  });

  it('does not mistake a scoped package name for an email', () => {
    expect(hits("import x from '@dszp/ironscales-lib'")).toEqual([]);
  });

  it('flags a public IPv4 address but not documentation, private or loopback ranges', () => {
    expect(hits('sender_ip: 8.8.4.4')).toEqual(['ip']); // leak-check:ignore-pattern
    for (const ok of ['192.0.2.1', '198.51.100.7', '203.0.113.9', '10.1.2.3', '192.168.1.1', '172.16.0.1', '127.0.0.1', '0.0.0.0'])
      expect(hits(ok), ok).toEqual([]);
  });

  it('flags a JWT and a secret-manager reference made of IDs', () => {
    expect(hits('jwt eyJhbGciOiJIUzI1NiJ9.eyJjb21wYW55Ijo5NDl9.abc')).toEqual(['jwt']); // leak-check:ignore-pattern
    expect(hits('KEY=vault://abcdefghijklmnopqrstuvwxyz/abcdefghijklmnopqrstuvwxyz/credential')).toEqual(['secret-ref']); // leak-check:ignore-pattern
    expect(hits('KEY=vault://Vault/Item/credential')).toEqual([]);
  });

  it('skips pattern rules on a line marked leak-check:ignore-pattern, but never the deny list', () => {
    expect(hits('ip 8.8.4.4 // leak-check:ignore-pattern')).toEqual([]);
    expect(hits('Contoso Widgets at 8.8.4.4 // leak-check:ignore-pattern')).toEqual(['deny']);
  });

  it('lets an allow-listed term through', () => {
    expect(hits('Copyright (c) 2026 David Szpunar')).toEqual([]);
  });

  it('never echoes the matched deny term, only its position', () => {
    const [h] = scanText('see Contoso Widgets', rules);
    expect(h).toMatchObject({ rule: 'deny', column: 5 });
    expect(JSON.stringify(h)).not.toMatch(/contoso/i);
  });
});

describe('scanPath', () => {
  it('flags files under directories that hold client data', () => {
    for (const p of ['out/20301201-150000/index.json', 'spikes/x.mjs', '.env.opgate', '.agents/vault.json', 'sub/.env'])
      expect(scanPath(p), p).toBe(true);
    for (const p of ['src/index.ts', '.env.example', 'tools/leak-check.mjs', 'docs-public.md']) expect(scanPath(p), p).toBe(false);
  });
});

describe('buildDenylist', () => {
  it('collects names, domains, owner and recipient emails, and allow-list values from a snapshot', () => {
    const terms = buildDenylist([
      { id: 123456, name: 'Contoso Widgets', areas: {
        company: { domain: 'contoso.test', ownerEmail: 'own@contoso.test', ownerName: 'Bob Example' },
        incidentAlerts: { recipients: ['soc@contoso.test'] },
        campaignReportRecipients: [{ email: 'cr@contoso.test', full_name: 'Carol Report' }],
        allowList: { entries: [{ value: 'vendor.test' }] },
      } },
    ]);
    for (const t of ['Contoso Widgets', 'contoso.test', 'own@contoso.test', 'Bob Example', 'soc@contoso.test', 'cr@contoso.test', 'Carol Report', 'vendor.test', '123456'])
      expect(terms, t).toContain(t);
  });

  it('skips terms too short to match safely and IDs under five digits', () => {
    const terms = buildDenylist([{ id: 1803, name: 'AB', areas: {} }]);
    expect(terms).not.toContain('AB');
    expect(terms).not.toContain('1803');
  });
});
