# Windows evaluation fixture launcher

Persistent fixture for the Tormie Windows desktop acceptance run. It starts the **real** account
service on loopback, seeds deterministic synthetic content, replaces the external model and speech
providers with scripted deterministic ones, and exposes gate/release controls to the isolated test
harness on a separate loopback port.

Scope: [system matrix](../../docs/windows-desktop/system-evals.md) — "Fixtures and orchestration",
W-S001, W-S005–W-S009, W-S016 and W-S020.

## Usage

```powershell
node apps/windows/eval/start-fixture.mjs --port <unused-port> --data-dir <private-root> --seed windows-eval-v1
```

| Argument | Meaning |
| --- | --- |
| `--port` | loopback port of the primary account service (required) |
| `--data-dir` | private root for service data, manifest, receipts and credentials (required) |
| `--seed` | fixture seed, for example `windows-eval-v1` (required) |
| `--control-port` | loopback port of the fixture-only control API (default: an unused port) |
| `--notes` | number of synthetic filler notes; the matrix values are 0, 1, 50, 120, 2000, 5025 |
| `--second-realm-port` | also start a second, independent service with its own data directory |
| `--reset` | reinitialize the data directory instead of reusing it |

The launcher prints one machine-readable ready line and then stays up across Windows and Web client
relaunches:

```json
{"event":"ready","seed":"windows-eval-v1","mode":"seeded","digest":"…","origins":{…},"control":"http://127.0.0.1:…"}
```

It binds `127.0.0.1` only. There is no production origin, no provider credential and no private
`.env`: the configuration is built in-process from fixed synthetic values.

## What runs

- `server/http.mjs` `createApplication()` — the real account service, with a private
  `TORMIE_DATA_DIR` and a synthetic AI/voice configuration.
- `scripts/serve.mjs` `createPreviewServer()` — the real HTTP listener and Web client assets.
  The application is wrapped by a fixture gate that only holds, drops or cuts traffic; it never
  changes what the service does.
- A scripted provider transport replaces every outbound provider call. The model endpoint is a
  reserved invalid host and the transcription endpoint is the repository's Doubao branch; both are
  answered locally. Any other outbound URL is refused and counted as a blocked external call.

## Private data root

```text
<data-dir>/
  service/                  SQLite originals, revisions and assets of the primary realm
  second-realm/             SQLite data of the independent second realm
  fixture-manifest.json     non-secret manifest: origins, aliases, UUIDs, record ids, hashes
  fixture-credentials.json  secrets: control token, account passwords and sessions (mode 0600)
  control-token.txt         the fixture control token (mode 0600)
  events.jsonl              append-only receipt log
  counters.json             provider admission and receipt counters
```

Nothing in this directory belongs in Git.

## How a harness reads credentials

Credentials are delivered only through the private fixture-only channel, never through the product
API and never in Git.

```javascript
const credentials = JSON.parse(fs.readFileSync(path.join(root, 'fixture-credentials.json'), 'utf8'));
const control = { origin: credentials.control.origin, token: credentials.control.token };
const accountA = credentials.accounts.find(account => account.alias === 'A');
const response = await fetch(accountA.origin + '/api/v1/auth/email/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: accountA.email, password: accountA.password, client: 'native' }),
});
```

Sign-in always goes through the public email login route. The stored `access_token` is a convenience
for the current run; the password works for any later run against the same data directory.

## Control API

The control port is a separate loopback listener with its own token. It is not part of the product
API surface: `GET /api/v1/control/status` on the product origin answers `404`.

Send the token in `X-Fixture-Token` or as `Authorization: Bearer <token>`.

| Method and path | Body | Effect |
| --- | --- | --- |
| `GET /control/status` | | seed, mode, digest, origins, cut state, held requests, rules, counters, manifest |
| `GET /control/counters` | | provider admissions and receipts per realm |
| `POST /control/counters/reset` | | reset the provider counters |
| `POST /control/hold` | `{method?, path?, path_prefix?, count?}` | hold the next matching request before the service sees it |
| `GET /control/held` | | list the currently held requests |
| `POST /control/release` | `{id?}` | release one held request, or all of them |
| `POST /control/drop` | `{method?, path?, path_prefix?, count?}` | drop the next matching response after the service committed it |
| `POST /control/model/hold` | `{count?}` | hold the next model calls after the service admitted them, so a run exists and is still answering |
| `POST /control/model/release` | | release every held model call |
| `POST /control/cut` | | cut the fixture connection: live sockets are destroyed and new connections are refused |
| `POST /control/restore` | | restore the fixture connection |
| `POST /control/restart` | `{realm?}` | restart the primary service against the same data directory and origin |
| `GET /control/events?since=&limit=` | | recent receipt events |
| `GET /control/manifest` | | the current manifest |
| `POST /control/stop` | | stop the fixture cleanly (Windows cannot deliver SIGTERM to a child) |

A hold or drop rule matches on the request path, consumes itself once, and never changes the
request. A held request is not dispatched to the service until it is released. A dropped response is
discarded only after the service produced it, so the durable write stays committed and the client
sees a lost acknowledgement.

A model hold is different in one respect: the service has already created the run and admitted the
model call, and only the answer is withheld. That is what makes a cancellation race and a
mid-run client kill observable — the run is real and running while the model is still working.

`GET /control/status` reports the model gate under `model` (`armed` and the currently waiting calls).

## Manifest shape

```json
{
  "schema": "tormie.windows-eval.fixture/1",
  "seed": "windows-eval-v1",
  "created_at": "…",
  "mode": "seeded | reused | reinitialize",
  "data_root": "…",
  "origins": { "primary": "http://127.0.0.1:…", "second_realm": "http://127.0.0.1:…" },
  "control": { "origin": "http://127.0.0.1:…", "token_file": "…" },
  "service_directories": { "primary": "…", "second_realm": "…" },
  "fixture": {
    "seed": "windows-eval-v1",
    "notes": { "bulk_requested": 120, "bulk_seeded": 120, "total_seeded": 129 },
    "accounts": [{ "alias": "A", "email": "…", "user_id": "…", "realm": "primary", "verified": true }],
    "records": [{ "alias": "A", "id": "…", "version": 1, "kind": "text", "role": "fixture_note",
                  "captured_at": "…", "tags": [], "text_sha256": "…", "byte_length": 61,
                  "assets": [{ "filename": "…", "mime": "image/png", "size_bytes": 123, "sha256": "…" }] }],
    "attachments": [{ "filename": "fixture-landscape.png", "mime": "image/png", "size_bytes": 123,
                      "sha256": "…", "orientation": "landscape", "width": 96, "height": 48 }],
    "expected": {
      "fixture_note": { "id": "…", "v1": { "text_sha256": "…", "byte_length": 61 },
                        "v2": { "text_sha256": "…", "byte_length": 96 } },
      "model_replies": { "notes_citation": "…", "message_only": "…" },
      "asr": { "transcript": "…", "utterances": [] }
    }
  },
  "second_realm": { "records": [], "attachments": [] },
  "deterministic": { "digest": "…", "scope": "seed, accounts, records, attachments and expected hashes" }
}
```

Record roles: `fixture_note`, `multiline_original`, `nested_tags`, `equal_timestamp_a`,
`equal_timestamp_b`, `excluded_source`, `image_landscape`, `image_portrait`, `audio_original`,
`b_canary`, `bulk`.

`notes.total_seeded` counts the primary realm's records; `fixture.records` additionally holds
account B's canary, and `fixture.accounts[].alias` says who owns each record.

## Receipts

`events.jsonl` is append-only, one JSON object per line:

| Event | Meaning |
| --- | --- |
| `request_accepted` | the service accepted the operation |
| `response_committed` | the service finished its durable work and produced the response |
| `request_held` / `request_released` | a request was held before the service saw it, then released |
| `response_dropped` | the response was discarded after the commit (`"committed": true`) |
| `connection_cut` / `connection_restored` / `connection_refused` | the fixture connection state |
| `provider_model_admissions` / `provider_model_receipts` / `provider_asr_admissions` / `provider_asr_receipts` | provider traffic |
| `provider_blocked_external_calls` | an outbound URL the fixture refused |
| `provider_scope_violation` | a message-only request that carried fixture source text |
| `service_restarted`, `fixture_reused`, `fixture_reinitialized`, `fixture_ready`, `fixture_stopped` | fixture lifecycle |

`counters.json` holds the same provider counters per realm:
`model_admissions`, `model_receipts`, `asr_admissions`, `asr_receipts`,
`blocked_external_calls`.

## Determinism and re-runs

- The same seed and note count always produce the same `deterministic.digest` and the same content
  hashes, including on a fresh data directory.
- Account and record identifiers are derived from the seed, so the manifest is reproducible.
  Service-assigned asset identifiers are runtime values and are recorded by name, MIME type, byte
  count and SHA-256 instead.
- A rerun against the same seed and note count reuses the existing data directory
  (`"mode": "reused"`). Any other case starts from a clean directory: the previous service
  directory is **moved aside** inside the private root as `service-previous-<timestamp>` and is
  never deleted.

## Verification harness

```powershell
node apps/windows/eval/verify-fixture.mjs --notes 120 --data-dir C:\Users\49595\tormie-win-eval\fixture-<random>
```

It starts the fixture on unused ports, proves the configuration, A/B isolation, the fixture note
hashes, a held-then-released request, a dropped acknowledgement, the deterministic chat and
transcription runs, the provider counters, the second realm, a service restart, the connection cut
and the clean stop, and prints one PASS/FAIL line per check.

## Acceptance orchestration

```powershell
node apps/windows/eval/acceptance/run-acceptance.mjs --run-root <private-run-root> --notes 120
```

The orchestrator publishes and installs the candidate, launches each phase from the installed Start
menu entry, drives it through `Tormie.Windows.EvalRunner` and writes one JSON Lines ledger row per
declared case. It hashes the installed executable, compares it with the install receipt and records
the commit and whether the working tree was clean; `--require-clean` refuses a dirty tree. The
default run is every phase — `1,2,3,4,5a,5b,6,7,8a,8b,9,10,11,12,13,14a,14b,15,16a,16b,17a,17b,18,19,20` —
`--phases` selects a subset and `--skip-install`, `--skip-web` skip the corresponding steps. What
each case is covered by is recorded in [COVERAGE.md](COVERAGE.md).

Between phases the orchestrator runs `reset-controls.mjs`, which releases every held model call
and every held request. A phase that stops on a failed assertion never reaches its own release
step, so without this the next phase would inherit the fault. A cut connection is deliberately
left as the next phase found it, because a phase that begins offline asserts the offline state.
Phase 1 ends with the connection cut, so a subset that starts a later phase straight after it —
`--phases 1,13`, for example — has no service to reach; include phase 2, which restores the
connection, or run the default order.

## Measurements

```powershell
# cold start: launch to first window, p95 acceptance line 2000 ms
powershell -NoProfile -ExecutionPolicy Bypass -File apps/windows/eval/measure-cold-start.ps1 `
  -Shortcut <installed .lnk> -StateRoot <clean-profile> -Iterations 20 -Output <private-root>/cold-start.json

# offline save: Save to durable local storage, p95 acceptance line 250 ms
powershell -NoProfile -ExecutionPolicy Bypass -File apps/windows/eval/measure-offline-save.ps1 `
  -Shortcut <installed .lnk> -Origin <fixture origin> -Email <account> -Password <password> `
  -StateRoot <clean-profile> -ControlOrigin <control origin> -ControlToken <token> `
  -Iterations 20 -Output <private-root>/offline-save.json
```

Both scripts stop the stopwatch on an observation, so a passing sample is an upper bound that
includes a few milliseconds of UI Automation latency.

## Known limits

- The scripted model answers with a complete JSON completion. It does not stream a tool turn, so
  the fixture exercises the deterministic completion path rather than the tool-approval path.
- The fixture owns its data directory. It moves a superseded directory aside; removing it stays an
  operator decision.
