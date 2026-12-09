# Changelog

All notable changes to `@dszp/ironscales-lib` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] — 2026-12-09

First release. Read-only.

### Added

- `IronscalesReadClient`: requests a token limited to the four view scopes (`READ_SCOPES`, or a
  subset through `scopes`), re-mints it on HTTP 401, retries HTTP 429, and never puts the key or
  token in an error. It has no method that changes anything; the transport sends GET, plus POST to
  three read-only search paths.
- Settings methods for every area a snapshot compares: company, stats, features, account takeover,
  allow list, incident and challenged alerts, SAT setup, SAT ignored IPs, campaign report
  recipients, 911 email, and auto-sync.
- Section methods for the rest of the readable AppAPI: `companies`, `licensing`, `mailboxes`,
  `incidents`, `mitigation`, `emails`, `sat`, and `vendors`. Paged endpoints return a `Page`;
  `collectPages` reads every page and throws past `maxPages` instead of returning a partial list.
- `gatherSnapshot`, which records a failed read per company and area instead of stopping, and
  `drift` and `diff` for comparing clients with a baseline company and two snapshots with each other.
- The `ironscales` CLI: `snapshot`, `drift`, and `diff`. It reads the key only from
  `IRONSCALES_API_KEY` and writes snapshots with mode `0700` directories and `0600` files.
- A leak check (`tools/leak-check.mjs` and the hooks in `.githooks/`) that refuses commits and pushes
  carrying client data, using a deny list kept outside the repository.

[Unreleased]: https://github.com/dszp/ironscales-lib/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/dszp/ironscales-lib/releases/tag/v0.1.0
