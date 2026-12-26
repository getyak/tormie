# Shared Mac chat with Pi and Codex

Local source verification on 2026-12-16. All notes, accounts and host registrations in the live check are synthetic. No production service, installed application, or device update is part of this check.

## Execution model

A shared task with a scoped tool catalog starts one isolated [ACP prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn). The Mac owns the authenticated remote broker and a private, per-task MCP socket. Codex uses its existing ephemeral CLI session and Pi uses an explicit extension inside a fresh RPC runtime. No global plugins, user CLI history, shell or file tools are added. A different task starts with fresh authority and only the service-admitted history.

The host checks the tool against the frozen and live catalogs, serializes requests, handles approvals and verifies the lease before releasing results. Only the final answer passes through the reply channel after the final evidence check. Tool and generation progress refresh the inactivity timer. Pi can compact inside the task after a separate lease check. A short page handle resolves to the exact broker cursor in memory. The underlying service still validates the query and revision.

The service admission, individual result, source display and final reply budgets remain in force. Native turns no longer accumulate repeated tool descriptions and tool outputs in CLI prompt history. Older catalogs and other executors still use the text protocol, with unchanged schema lists omitted after the first round.

## Reproduce

Run the provider checks manually on a Mac with authenticated CLIs. They contact the configured model providers and use a disposable local SQLite service. They do not require a Tormie login.

```sh
node --test apps/macos-prototype/tests/scoped-chat-mcp.test.mjs
TORMIE_QA_PI_MODEL=deepseek-flash node apps/macos-prototype/tests/live-scoped-chat.mjs
TORMIE_QA_RECENT=1 TORMIE_QA_PI_MODEL=deepseek-flash node apps/macos-prototype/tests/live-scoped-chat.mjs
```

Omit the model override to use the current Pi selection. Pass `pi` or `codex` as a positional argument to run only that executor. The script checks the original versions, project facts, citation targets and saved answer. The paging scenario has four notes in two projects. The recent-notes scenario adds an older distractor and uses an informal Chinese request without a prescribed tool sequence.

The automated transport fixture sends 12 results of 18,000 characters through a real MCP socket with 22 synthetic schemas and a simulated executor. It also exercises grant changes, cancellation, exact-action review, invalid cursors and safe error feedback. This fixture does not measure a model's context window or force a live compaction.

## Observations

- The final recent-notes run used Pi 0.85.1 with DeepSeek Flash and Codex CLI 0.163.0. Each sent one ACP prompt, counted four notes in seven days, read all four, grouped them into the two expected projects and saved four verified citations. The older note was excluded. Wall times were 7.7 s and 62.5 s respectively. These are individual runs. Codex recovered from one invalid list request by searching instead.
- The default Pi MiMo provider rejected the configured credential (HTTP 401), even with no tools. The alternate model was selected only in the test process. A separate check confirmed the fixed model_auth diagnostic.
- Mac mini verified source checksums, npm run check and 145 targeted tests. An earlier full suite on the working snapshot had 2,503 passes, 64 skips and three failures. The native Keychain isolation check failed over SSH and passed on the MacBook. WebKit review-card teardown reported an access-control error and the browser service onboarding test returned HTTP 409. All three reproduced in a separate Mac mini run. The full suite preceded the last prompt and pagination refinements.
