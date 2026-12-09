# Contributing to `@dszp/ironscales-lib`

Bug reports and pull requests are welcome. Each rule below exists for a specific reason.

## Get started

The package manager is pnpm. The library has no runtime dependencies; keep it that way.

```sh
pnpm install
pnpm test        # the offline suite: must pass with no key and no setup
pnpm typecheck   # also checks the type-level API-surface assertions
pnpm build && pnpm build:cli
```

Live tests are named `*.live.test.ts` and skip themselves when `IRONSCALES_API_KEY` is not set.

## Rules

### 1. Use only fictional data

Every company, person, domain, email address, IP address, and ID in code, comments, tests, and
documentation must be invented or reserved:

| Use | Prefer |
|---|---|
| Domains and hosts | `example.com`, `acme.example` |
| Email addresses | `soc@acme.example` |
| IP addresses | `192.0.2.0/24` (RFC 5737) |
| Company names | `Acme`, `Acme Division 1` |
| Company IDs | `10001`, `10002` |
| Keys and tokens | `key-0000-not-a-real-key` |

### 2. Never commit client data

Snapshots and raw API responses contain client names, domains, allow-list entries, and email
addresses. Don't put them in code, tests, issues, pull requests, or commit messages. `out/` and
`spikes/` are ignored by git for this reason. To report a bug, describe the shape of the data (for
example, "an allow list with 101 entries"), not the data itself.

If you hold client snapshots, turn on the leak check. It refuses a commit or push that carries
client data:

```sh
pnpm leak:hooks                    # use the hooks in .githooks/
pnpm leak:denylist out/<snapshot>  # build the deny list from a snapshot
pnpm leak:check                    # scan every tracked file and every commit now
```

The deny list holds client names, domains, and email addresses, so it is written outside the
repository, to `~/.config/ironscales-lib/leak-denylist.txt` with mode `0600`. Each rebuild adds to
it, so a client that leaves keeps being blocked. A term that may appear even though a snapshot
contains it, such as your own name, goes in `leak-allow.txt` in the same directory.

| Hook | Checks |
|---|---|
| `pre-commit` | The staged changes, and paths under `out/`, `spikes/`, `.agents/`, or `.env*` |
| `commit-msg` | The commit message |
| `pre-push` | Every commit being pushed: added lines, messages, and author fields. Then any local `.git/hooks/pre-push`. |

Besides the deny list, the check flags email addresses outside test and vendor domains, public IP
addresses, JWTs, and secret-manager references made of IDs. A test fixture that needs a fake
email or IP address can end its line with `leak-check:ignore-pattern`. That marker skips only the
pattern rules: a deny-list term on the line is still caught. Reports name the file, line, and rule,
never the matched text.

CI runs the pattern rules only, because the deny list must not reach a public log.

### 3. Keep credentials out of errors and arguments

The transport builds every error message itself. It keeps only a short `detail` string from a JSON
error body, with the key and the current token replaced by `[redacted]`, and drops anything else.
The CLI takes the key only from the environment. Any change to error handling needs a test showing
that the key and token cannot appear in the resulting error.

### 4. Keep `src/` free of Node

Don't import `node:*` anywhere in `src/`. Use web APIs such as `fetch`, `URL`, and `atob`.
`tsconfig.json` sets `"types": []`, so a Node import fails `pnpm build`. Don't change that setting to
make an error go away. The CLI uses Node and lives in `cli/`, with its own `tsconfig.cli.json`.

### 5. Keep reads and writes structurally separate

`IronscalesHttp` is held in a `#private` field and is never exported from `src/index.ts`.
`IronscalesReadClient` has only GET methods, mints its token with `READ_SCOPES`, and has no generic
request method. Holding a read client therefore proves the holder cannot change anything.

Don't export the transport, don't add a scopes option to the read client, and don't add a generic
request method. A future write client will be a separate class with its own transport and edit
scopes. `readClient.test.ts` asserts the read client's exact method list at the type level.

### 6. Doc comments are public API

Doc comments ship in `dist/*.d.ts` and appear in every consumer's editor. Write them for a
stranger.
