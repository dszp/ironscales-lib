# Architecture

This document explains why the library has its shape and which API behaviors it works around. The
rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Layout

```
src/
  errors.ts       IronscalesApiError: the only error type for API failures.
  http.ts         IronscalesHttp: token minting, retries, error redaction. Not exported.
  readClient.ts   IronscalesReadClient: the settings reads, plus one property per section.
  sections.ts     The section classes: companies, licensing, mailboxes, incidents, mitigation,
                  emails, sat, vendors.
  paging.ts       Page, toPage, collectPages.
  model.ts        Loose wire types.
  snapshot.ts     gatherSnapshot: the only orchestration I/O. Collects failures.
  compare.ts      drift and diffSnapshots: pure functions over snapshots.
  index.ts        The barrel. Explicit named exports.
  testkit.ts      Recording mock fetch. Excluded from the build.
cli/
  main.ts         Argument parsing and commands.
  io.ts           Snapshot files (0700 directory, 0600 files, no overwrite).
  format.ts       The findings table.
```

## Reads cannot write

The read client's guarantee comes from three layers:

1. **The class.** The transport sits in a `#private` field and is not exported. The read client
   and its sections expose only named reads and no generic request method. The transport sends a
   POST only to three documented reads that take their filters in a JSON body
   (`READ_POSTS` in `http.ts`); any other POST is refused before a request is made.
2. **The token.** The read client mints its token with view scopes only: `READ_SCOPES`, or a
   subset passed as `scopes`. The constructor throws on any scope outside `READ_SCOPES`.
3. **The API.** IRONSCALES issues the token for the requested scopes only, so a write made with it
   is expected to be refused by the server. That refusal has not been tested yet; confirm it with
   one harmless call before adding a write client.

A write client will be a separate class with its own transport, built with the edit scopes it
needs.

## Token handling

`POST /get-token/` takes the key and a scope list and returns a JWT. The JWT payload carries an ISO
8601 `expiration` string, not the standard numeric `exp`; tokens last 7 days. The transport
re-mints 60 seconds before `expiration`. When the payload can't be decoded, it keeps the token until
the API returns 401. On a 401, it re-mints once and retries the call once.

A 429 is retried up to three times, waiting for `Retry-After` seconds (at most 60) when the header
is present and 5 seconds otherwise. Each request times out after 30 seconds by default
(`timeoutMs`) and then fails as a network error.

## Paging

| Endpoint | Page fields |
|---|---|
| allow list | `page`, `pages_count` |
| SAT ignore-IPs, campaign-report recipients | `page`, `total_pages`, `data` |
| company list | none: one response holds every company |
| company list v2, mailboxes, incidents, SAT lists, escalated emails, and most section reads | `page`, `total_pages`, usually `total_count`, and a list under an endpoint-specific key |
| latest impersonation (GET) | `page: null`, `total_pages: null`: one capped response |
| vendors | `limit` and `offset` |

The settings methods read every page themselves. The section methods return one `Page`, which
names the list `items` whatever key the API used and keeps the other top-level fields in `meta`.
`collectPages` follows them with the same stopping rules and the same 100-page limit as the
settings pager.

The allow list returns **HTTP 400** for a page past the last, not an empty page. The pager therefore
never requests a page beyond the reported count. It also stops when the count is missing or zero,
and when a page is empty. If the API reports more than 100 pages, the read fails with
`paging exceeded 100 pages` rather than return a truncated list.

## Where the Swagger is wrong

The published Swagger lists the scopes each endpoint requires. Live calls show those lists are not
always the enforcement:

- `GET /company/{id}/features/` lists `partner.company.edit` but succeeds with view scopes.
- `/settings/{id}/…` lists only `company.view`. A partner token needs `company.view` for client
  companies; `partner.company.view` alone returns 403.
- `GET /integrations/{id}/integration-status/` returns 403 with view scopes, so the library does not
  read it.
- `GET /incident/{id}/scanback-list/` lists view scopes but returns 403 without
  `partner.mitigation.view`.
- `GET /mailboxes/{id}/user-campaigns-performance/` needs `customPeriodFrom` and `customPeriodTo`
  in `MM-DD-YYYY` format when `period` is 5. Other periods need neither.
- `POST /sat/{id}/participants/search/` documents a minimum of 2 characters, but the API needs
  3. The client checks the length before it calls the API.
- `GET /incident/{id}/{status}/` accepts only `open`, so the client calls it `incidents.openIds`.

The default Swagger URL serves the company-type spec, which omits the `/company/…`, `/plans…`, and
`/integrations/…` endpoints. The partner-type spec is at `/appapi/docs/partner-full/?format=openapi`.

## Failures are collected, not thrown

A sweep across many companies should not fail because one company lacks a license for one area.
`gatherSnapshot` records each failed read in `failures` with its company, area, and status, and
continues. `drift` and `diff` report an area missing on either side as one `unavailable` finding instead of a
difference for every field. When the baseline company lacks an area, that area is `unavailable` for
every company. An area missing on both sides is still `unavailable` when either side recorded a
failure for it, so a read that failed everywhere never looks like agreement. The CLI also prints how
many reads failed when the compared snapshots were taken.

## Comparing lists

Lists compare as sets keyed by an identity chosen per list, so tenant-specific bookkeeping does not
look like drift:

| List | Identity |
|---|---|
| allow-list entries | `type`, `value`, `scope` |
| incident and challenged-email alert recipients | the email address, case-insensitive |
| SAT ignore-IP rules | `raw_values` |
| campaign-report recipients | `email`, case-insensitive |
| anything else | the whole item, with keys sorted |

These identities apply to `drift`, which compares different tenants. `diff` compares one tenant with
itself over time, so it matches list items on the whole item: an allow-list entry whose
`ignore_auth` changes shows as one removed and one added entry.

SAT languages are a fixed catalogue, so they are not compared as a list. Each language becomes
`languages.<short_name>.enabled` and `.default`, and a change to either is a flagged value finding.
