# Automatic live captions and voice polish

The owner confirmed that caption language belongs to the model. Remove the Chinese/English/keyboard selector, its persisted preference and fixed-locale Apple recognition. Keep the existing stack and PR/issue (GET-376 / PR #20).

- [x] Add a bounded Doubao streaming adapter and authenticated same-origin WebSocket bridge. Use the official bilingual model without an audio language override; no history, personalization context or provider credentials go to the client. Default to the existing bilingual resource only after a separate real mixed-language probe confirmed it works with the current credentials; blank configuration disables it. No purchase or provider fallback.
- [x] Replace device Speech with a lightweight bounded 16 kHz mono PCM preview stream. Keep original recording independent and preserve immediate sending. Live cloud captions require their own visible consent; an old on-device caption preference must not turn on microphone streaming.
- [x] Remove language controls and repeated settings copy. Keep necessary live/final transcript choices accessible. Fix confirmed sheet-start cancellation, Cancel hit area, truthful pending states and playback-download cancellation.
- [x] Test protocol/scopes/owner/origin limits, resource cleanup, mixed-language captions and buffer bounds using synthetic inputs. Repeat relevant host regressions, obtain independent review, push the concrete result, and preserve CI/Simulator/deployment gates if still blocked.

The shared host is paused with >100 Node processes. No heavy local build, Simulator acceptance or service activation is authorized by this continuation. Bounded host checks are allowed. An unavailable streaming entitlement remains explicit; the UI must not claim device locale selection is automatic model detection.

Ruling: permit one live preview and one file-ASR lane. This avoids dropping captions during fast consecutive capture while keeping conversion single-threaded and both lanes bounded. Shared-host pause and hosted CI billing still prevent full Simulator/UI acceptance and merge. Final independent review found no remaining actionable P0/P1/P2.
