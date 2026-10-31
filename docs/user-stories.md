# Delivery stories and acceptance ledger

Date: October 30, 2026 (Asia/Singapore). Target: a real shared service on the owner's Mac mini, with Web, native iOS and Agent clients. Targets below are proposed engineering budgets until measured in the named environment. A passing simulated adapter is never provider/device acceptance.

| ID | User story | Acceptance boundary |
| --- | --- | --- |
| AUTH-01 | Sign in with email and retain my account | Password is salted/hashed; session is server verified, expiring and revocable; same identity returns the same canonical UUID across clients and restarts. |
| AUTH-02 | Add Google and Apple to the same account | OAuth uses state, nonce, PKCE and verified issuer/audience. Linking starts from an authenticated session. The UUID and all existing notes/messages stay unchanged. A private-relay email never triggers guessed merging. Real provider acceptance requires configured clients and an actual sign-in. |
| AUTH-03 | Switch accounts without mixing data | Account A's delayed network result/outbox cannot enter B. Logout invalidates the session; each cache/outbox is bound to origin plus UUID. Wrong-owner record, media, cursor and token reads fail closed. |
| NOTE-01 | Save words exactly and inspect edits | Leading/trailing whitespace and original HTML/media bytes are retained; edits append immutable versions; stale edits return conflicts. Save succeeds independently of AI. |
| NOTE-02 | Import my complete flomo archive | Preserve 4,515 source records and all 190 referenced media, including 32 repeated-content records with distinct source IDs. Reimport adds no duplicates. Count, timestamps, tags, byte hashes and missing media are reconciled. Private content stays outside Git and test logs. |
| SYNC-01 | See a new note on another platform | Connected clients converge through a per-user committed cursor. A lost acknowledgement/retry does not duplicate a record. Offline writes retain durable outbox entries until acknowledged. |
| CHAT-01 | Continue the same conversation everywhere | All durable user/assistant messages, source snapshots and run states are server-owned and paginated. Reference selection alone never sends a message. |
| CONTEXT-01 | Continue long conversations without overflow | Full history stays stored; provider input uses a bounded, derived summary and recent turns. Selected sources identify exact versions. Oversized inputs fail explicitly or are bounded before dispatch. Summaries are neither originals nor permanent user preferences. |
| AI-01 | Receive a brief response after a new note | New interactive capture may request brief AI feedback with a visible opt-out. Import never requests AI. Provider outage cannot undo capture. AI authorship/source scope, waiting, cancellation and failure remain visible. |
| VOICE-01 | Capture voice without losing the original | Record and retain audio first, then request a labeled derived transcript. Permission denial, upload/transcription failure and retry leave the original recoverable. |
| AGENT-01 | Use CLI and MCP against the same data | CLI and stdio MCP call the same account-scoped API. MCP requires a scoped, expiring, revocable token; reads are default. No arbitrary shell, private vault mount or external messaging. |
| HARNESS-01 | Inspect bounded work and recover it | Runs persist pending/running/completed/failed/cancelled states, attempt limits, timeouts, metrics and source manifests. Restart reconciles interrupted attempts; late/cancelled work cannot publish. |
| FEEL-01 | Capture, wait and scroll comfortably | Keyboard/touch feedback, save acknowledgement, cross-client arrival, model waiting and frame intervals have separate measurements. Test populated/empty/error/offline/large-text/reduced-motion states and real network impairment. |

## Proposed performance budgets

Measure p50/p95/p99 and the environment, not just an average. Budgets target ordinary interaction on the configured Mac mini with a connected client RTT at or below 150 ms; remote-provider latency is reported separately.

| Interaction | Initial acceptance target | Calibration |
| --- | --- | --- |
| Press/keyboard visual feedback | p95 <= 100 ms | Event-to-next-paint marks; delayed/throttled CPU case |
| Durable server note/message acknowledgement | p95 <= 700 ms excluding media | Separate request, transaction and round-trip measurements |
| Connected cross-client visibility | p95 <= 3 seconds | Independent client write/read with distinct sessions; measure from acknowledged write |
| Record page / search | p95 <= 700 ms at 4,515 real records; bounded page <= 100 | Cold/warm, deep cursor, CJK/long text and 10k synthetic scale cases |
| Scrolling | target refresh-rate cadence; p95 <= 25 ms on a 60 Hz test display; long tasks reported | rAF interval/Long Tasks/DOM bound on Web; native Instruments/device capture is a separate gate |
| AI first response token | target <= 3 seconds; report provider p95, no fabricated SLA | Separate queue, connect, first-token and total times |
| AI completion | 45-second hard timeout, bounded output and cancellation | Provider slow/failure, retry, context-boundary and restart fixtures |
| Voice transcription | report upload time and processing/clip-duration ratio; 60-second timeout | Synthetic spoken clip plus empty/invalid/too-large input |

The real flomo package is for ingestion/read performance only. Provider and failure tests use synthetic text/audio. Do not include real notes in screenshots, telemetry or public reports. New notes may use provider processing only through the product's visible AI/voice actions.

## Evidence states

Each story is tracked as implemented, locally tested, service tested, provider tested and device tested. The delivery report must name unmet gates. Google/Apple configuration, real sign-in, physical-device scrolling, power/network loss and backup restore are independent gates rather than one general “all passed” claim.
