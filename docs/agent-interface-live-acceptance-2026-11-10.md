# Live agent acceptance — November 10, 2026

Status: passed against the actual shared HTTPS service and dedicated assistant
test account, using the current local MCP implementation and deployed Web UI.
No new service, native build or TestFlight release was activated.

## Account and data boundary

Fresh password login, API session restoration, the Web account surface and its
cookie session all matched the configured dedicated test identity. A read-only
audit of current service identity metadata independently confirmed that the test
UUID differs from other accounts and that there are zero cross-email identity
bindings. No private-account sign-in or private record acceptance was performed.

The MCP token granted only `records:read` and `records:write`. Message, model,
feedback and transcription tools were absent. Web record-list requests were
restricted to each run's unique synthetic marker before reaching the real
service; no fixture response was substituted and historical archive records
were excluded. Exact reads targeted only records created by these runs.

## Actual operations

The current MCP server was connected to the official SDK client through its
in-memory protocol transport. Its API client made real HTTPS calls to the
shared service. The deployed Web client ran in a new isolated headless browser
context, with real password login and semantic controls.

Normal saves returned committed IDs/versions. Exact-version reads preserved
Unicode, line breaks and trailing whitespace. To test an ambiguous outcome, the
client discarded an actual HTTP 201 response after the live service committed
the original. MCP correctly reported an unknown write outcome. Repeating the
same input/key returned the same saved ID; five additional retries still
produced no duplicate. This was client-side acknowledgement-loss injection, not
a system-wide network outage.

The real Web UI displayed the tool-created record and opened its original.
There were zero Web runtime errors. No user message or model request was sent
by this acceptance path. A final read-only service metadata audit confirmed
six distinct synthetic originals across the two data runs, all owned by the
test account and all still at version 1. Synthetic notes remain tagged
`synthetic/agent-background-20261110` for inspection. Originals were not deleted.

## Focus observation

A separate macOS probe waited for successful accessibility samples before the
final measured run began. It observed the frontmost process, top window,
focused window and focused UI element without reading window titles, field
values or text. It also subscribed to application-activation notifications.

| Measured phase | Duration | Valid focus samples | App/window/element changes | Activation events |
| --- | ---: | ---: | --- | ---: |
| Live MCP save, acknowledgement loss, retries and exact reads | 1,764 ms | 38 | 0 / 0 / 0 | 0 |
| Deployed Web record inspection | 1,667 ms | 36 | 0 / 0 / 0 | 0 |

The maximum gap between adjacent samples was 51 ms. The first samples arrived
33/39 ms after the respective phase began, and the final gaps were 7/24 ms.
No foreground application, top-window, focused-window or focused-element change
was observed. Pointer positions changed during the MCP phase, so this record
does not claim the physical pointer was stationary. Observation spacing and a
short Web dwell were excluded from per-operation timings.

## Measured latency

These are client-observed MCP round trips over the actual connection, including
the write's fresh account/scope check. They exclude password login, browser
startup, probe warmup and observation spacing. The sample is small and does not
establish a production percentile or a guarantee on another network.

| Final fully observed run | Samples | Measured latency |
| --- | ---: | --- |
| Fresh save | 1 | 85.8 ms |
| Recovery after lost acknowledgement | 1 | 86.9 ms |
| Additional same-key retries | 5 | Median 78.0 ms; range 76.5–90.0 ms |
| Exact-version reads | 7 | Median 40.2 ms; range 38.1–47.1 ms |
| Workspace status | 1 | 102.7 ms |

The earlier data run also passed real saves/retries/reads and Web inspection:
three fresh saves took 77.1–93.4 ms, and nine reads took 37.4–48.9 ms. Its probe
had not completed warmup before the first actions, so it was not accepted as a
complete focus run. The final run added a readiness barrier and independently
passed the full focus criteria. An initial navigation-helper mismatch against
the deployed UI was corrected before any test note was saved; it is not
represented as a successful first attempt.

## Cleanup and limits

Temporary scoped API tokens and both isolated Web/CLI sessions were revoked.
The final service metadata audit found zero remaining tokens with this
acceptance run's temporary name. All credentials stayed in memory or protected
process input; private evidence, account identifiers and service URLs remain
outside Git.

The configured native Simulator was busy with another build, so it was left
untouched. This establishes background API/MCP and headless Web operability,
not background AX/HID control of a native app, physical-device behavior or a
new native release. See [the adaptation record](agent-interface-2026-11-10.md)
for the implemented interface and previous synthetic regression coverage.
