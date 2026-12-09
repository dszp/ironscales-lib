# @dszp/ironscales-lib

Read an IRONSCALES partner's client companies through the IRONSCALES AppAPI, save their
configuration as snapshots, and see where clients differ from each other or from an earlier
snapshot. The client also reads licensing, mailboxes, incidents, mitigation statistics, escalated
emails, and security awareness training (SAT) campaigns, templates, and trainings.

This version reads only. The client requests a token limited to view scopes and has no method
that changes anything.

The library has no runtime dependencies and no Node imports, so it runs unchanged in Node, a
Cloudflare Worker, or a browser. The CLI needs Node 20 or later.

## Install

```sh
npm install @dszp/ironscales-lib      # or pnpm add / yarn add
```

The package is ESM only. It also installs the `ironscales` command; run it without a global
install with `npx -p @dszp/ironscales-lib ironscales <command>`.

## Requirements

- An IRONSCALES AppAPI key for a partner account. A company key works for that one company.
  The key is the "Company Token" under **Settings > General** in the IRONSCALES console.
- Node 20 or later for the CLI.

## Provide the API key

The CLI reads the key from the `IRONSCALES_API_KEY` environment variable and nowhere else. It
never takes the key as an argument, because command-line arguments are visible to other
processes on the machine.

Set it directly:

```sh
export IRONSCALES_API_KEY='…'
ironscales snapshot
```

Or resolve it from a secret manager at run time, so the key never sits in a file or your shell
history. Most secret managers can run a command with secrets injected as environment variables:

```sh
<your-secret-manager> run -- ironscales snapshot
```

## Use the CLI

### Take a snapshot

```sh
ironscales snapshot [--company <id>]... [--out <dir>]
```

The command reads every company the key can see, or only the companies you name with
`--company`. It writes `<out>/<YYYYMMDD-HHMMSS>/` (UTC) containing `index.json` and one
`<company-id>.json` per company. `--out` defaults to `out`.

Snapshots contain client data: names, domains, allow-list entries, and alert recipients. The
directory is created with mode `0700` and each file with `0600`. Keep snapshots out of version
control.

A read that fails for one company or one area is recorded in `index.json` under `failures` and
printed, and the sweep continues. Some areas return HTTP 403 for companies whose license does not
include that feature, such as security awareness training (SAT).

### Compare clients against a baseline

```sh
ironscales drift <snapshot-dir> --baseline <company-id> [--shared-lists <area,...>] [--all] [--json]
```

`drift` compares every company's configuration with the baseline company and prints the
differences. It skips `company`, `stats`, and `autoSync`, which hold identity and counts rather
than settings.

Lists are compared as sets, so order does not matter. Email addresses are compared without regard
to case. Allow-list entries match on type, value, and scope; who added an entry and when are
ignored. SAT languages are compared per language (`enabled` and `default`), not as a list.

List differences are often expected. Each client has its own allow list, for example. By default,
a list difference is reported but not flagged, and the table hides it. To flag the lists that
should match across clients, name their areas:

```sh
ironscales drift out/20301201-150000 --baseline 10001 --shared-lists incidentAlerts,challengedAlerts
```

`--all` shows unflagged differences too. `--json` prints the findings as JSON.

### Compare two snapshots

```sh
ironscales diff <before-dir> <after-dir> [--json]
```

`diff` reports every change to each company between two snapshots, including `stats` and
`autoSync`, and companies that were added or removed. It compares list items in full, so a change
to any field of an allow-list entry shows up.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | `drift` or `diff` found no flagged difference; `snapshot` finished. |
| 1 | `drift` or `diff` found a flagged difference; `snapshot` could not read the company list; or another error. |
| 2 | Usage error, or `IRONSCALES_API_KEY` is not set. |

## Use the library

```ts
import { IronscalesReadClient, gatherSnapshot, drift } from '@dszp/ironscales-lib';

const client = new IronscalesReadClient({ apiKey });
const companies = await client.listCompanies();
const features = await client.getFeatures(companies[0].id);

const snapshot = await gatherSnapshot(client, { concurrency: 4 });
const findings = drift(snapshot, 10001, { sharedLists: ['incidentAlerts'] });
```

Pass `fetchImpl` to supply your own `fetch`, for example in tests.

### Settings methods

These methods read what `snapshot` and `drift` compare. Each returns the whole result, following
every page.

| Method | Endpoint |
|---|---|
| `listCompanies()` | `GET /company/list/` |
| `getCompany(id)` | `GET /company/{id}` |
| `getStats(id)` | `GET /company/{id}/stats/` |
| `getFeatures(id)` | `GET /company/{id}/features/` |
| `getAccountTakeover(id)` | `GET /settings/{id}/account-takeover/` |
| `getAllowList(id)` | `GET /settings/{id}/allow-list/`, every page |
| `getIncidentAlerts(id)` | `GET /settings/{id}/incident-alerts/` |
| `getChallengedAlerts(id)` | `GET /settings/{id}/challenged-alerts/` |
| `getSatSetup(id)` | `GET /sat/{id}/setup/` |
| `getSatIgnoreIps(id)` | `GET /sat/{id}/ignore-ips/`, every page |
| `getCampaignReportRecipients(id)` | `GET /sat/{id}/campaign-report-recipients/`, every page |
| `get911Email(id)` | `GET /company/{id}/911-email/` |
| `getAutoSync(id)` | `GET /company/{id}/auto-sync/` |

### Section methods

The rest of the readable API is grouped by area under properties of the client. Option names are
the API's own query parameter names, so the IRONSCALES Swagger describes them.

| Section | Methods | Endpoints |
|---|---|---|
| `companies` | `listPage`, `listDetailed`, `autoSyncGroups`, `syncedMailboxes` | `/company/list/v2/`, `/company/{id}/auto-sync/groups/` and `/mailboxes/` |
| `licensing` | `plan`, `planDetails`, `domains`, `domainsDetails`, `domainStats` | `/plans/…`, `/plans-details/…` |
| `mailboxes` | `list`, `complianceReport`, `campaignPerformance` | `/mailboxes/{id}/…` |
| `incidents` | `list`, `scanbackList`, `openIds`, `get`, `remediationStatuses`, `accountTakeoverDetails` | `/incident/{id}/…` |
| `mitigation` | `stats`, `statsV2`, `emailStats`, `mostTargetedDepartments`, `mostTargetedEmployees`, `incidentDetails`, `latestImpersonation`, `impersonation`, `mitigations` | `/mitigation/{id}/…` |
| `emails` | `list` | `/emails/{id}/` |
| `sat` | `campaigns`, `campaignLookup`, `campaign`, `campaignStats`, `campaignSummaries`, `campaignParticipants`, `templates`, `templateCategories`, `trainings`, `trainingProviders`, `trainingPreview`, `ctaPages`, `landingPages`, `participants`, `searchParticipants` | `/sat/{id}/…`, `/campaigns/{id}/…` |
| `vendors` | `list` | `/vendors/{id}/` |

A paged endpoint returns one page as a `Page`: `{ items, page, totalPages, totalCount, meta }`.
`meta` holds any other top-level fields the API sent. To read every page, pass the call to
`collectPages`, which throws instead of returning a partial list when the API reports more than
`maxPages` pages (default 100):

```ts
import { collectPages } from '@dszp/ironscales-lib';

const mailboxes = await collectPages((page) => client.mailboxes.list(id, { page, items_per_page: 100 }));
```

Some endpoints are large. A busy company can have thousands of pages of escalated emails a month,
so narrow `emails.list` with `start_time` and `end_time` and page through it yourself.

Three reads take their filters as a JSON body and are sent as POST: `mitigation.impersonation`,
`mitigation.mitigations`, and `sat.searchParticipants`. The transport sends a POST only to those
three paths.

Two methods have not been run against live data. `incidents.accountTakeoverDetails` needs an
account-takeover incident, and none existed when it was written. `vendors.list` needs Vendor Base,
which returns HTTP 403 ("Vendor Base is not enabled for this company") when the company does not
have it.

Failed calls throw `IronscalesApiError` with `status` (0 for a network failure), `path`, and an
optional `detail`. Errors never contain the API key or a token.

## Scopes

By default, the read client requests all four view scopes in `READ_SCOPES`:

| Scope | Needed for |
|---|---|
| `partner.company.view` | the company list, and most reads of client companies |
| `company.view` | `/settings/` and the other company-level reads. `partner.company.view` alone returns HTTP 403 on these. |
| `partner.license.view` | `licensing.plan` and `licensing.planDetails` |
| `partner.mitigation.view` | `incidents.list` and `incidents.scanbackList` |

IRONSCALES refuses to issue a token for a scope the account lacks. If your key isn't allowed the
license or mitigation scope, pass a subset with `scopes`. The reads that need a scope you dropped
then return HTTP 403:

```ts
const client = new IronscalesReadClient({ apiKey, scopes: ['partner.company.view', 'company.view'] });
```

The constructor accepts only read scopes. Any other scope throws.

No read scope opens these endpoints, so the library doesn't read them:

- `GET /integrations/{id}/integration-status/` needs `partner.company.edit`.
- `GET /deepfake/{id}/events/` needs `partner.all` or `company.all`.
- `POST /sat/{id}/participants/` (calculate participants) needs `company.edit`.

The published Swagger does not match the API's behavior in every case. It lists
`partner.company.edit` for `GET /company/{id}/features/`, which in practice succeeds with view
scopes. The partner-type Swagger is at
`https://appapi.ironscales.com/appapi/docs/partner-full/?format=openapi`; the default URL omits
the company, plan, and integration endpoints.

## Develop

```sh
pnpm install
pnpm test        # offline; needs no key
pnpm typecheck
pnpm build && pnpm build:cli
```

With `IRONSCALES_API_KEY` set, `pnpm test` also runs `src/readClient.live.test.ts`, which reads
one company through every settings method and every section.

If you keep client snapshots in your working copy, turn on the leak check before you commit:
`pnpm leak:hooks`, then `pnpm leak:denylist out/<snapshot>`. It refuses a commit or push that
carries client names, domains, or email addresses. [CONTRIBUTING.md](CONTRIBUTING.md) explains it.

See [CHANGELOG.md](CHANGELOG.md) for changes and [ARCHITECTURE.md](ARCHITECTURE.md) for how the
library is built.

## License

MIT
