# Direct analysis and reply language on Mac

Implemented November 10, 2026 in the runnable Mac preview. This supersedes the editable Ask Tormie invitation described in the earlier built-in Agent delivery.

## Experience

Choose an Agent from a card to start analysis immediately. Tormie and personal Pi Agents share the same flow; there is no second request dialog. Original version references, existing discussions, account Memory provenance and configured tool permissions remain intact. Analysis uses context already available to that Agent without expanding its access to the library.

Opening or requesting analysis reveals that run's reply in the discussion, including long threads. It does not leave the person at an earlier failure or old reply. Subsequent manual scrolling remains preserved.

Settings opens from the account row, the Mac Settings menu or Command-comma. Language has two independent rows. Interface language is an English placeholder marked Coming later and cannot be changed. Agent reply language works now: Automatic, English, Simplified/Traditional Chinese, Japanese, Korean, Spanish, French, German and Portuguese. Selection saves immediately and reports a failure in place. Automatic follows an authored request, or the note's language for generated analysis. Explicit per-message language requests take precedence; original quotes/code/names retain their text.

The preference belongs to the current account's workspace on this Mac. It applies to Tormie and local personal Agents, survives restart and stays isolated from demo/other accounts. Phone/Web preference synchronization is not implemented. New runs freeze the current language; changing the setting never rewrites old replies or changes queued/running work. After a completed reply, choosing the Agent with a newly selected language starts a new analysis in the existing discussion. Failed/interrupted work is never silently retried through a language change. Opening a saved reply remains passive.

## Actual verification

Mac tests: 155 passed. Shared repository tests: 511 passed, one existing environment skip. Syntax, packaged-resource and document checks passed. The native AppKit executable compiled successfully, all 38 installed runtime resources matched source, and deep/strict bundle signing passed.

Actual Chromium/Vditor UI tests cover direct Tormie/Pi selection without a request dialog, revealing the requested reply in long discussions, double-click admission, settings failure/retry and persisted language. HTTP tests cover delayed/stale account leases, restart isolation, admission-time language freezing, reanalysis in the same thread after a language change, and preservation of failed attempts. Pi/cloud prompt tests keep source versions and authored follow-ups unchanged. Settings alone starts no model request.

The installed Mac helper's actual frontend was also exercised in Chromium: open its saved language settings, choose Tormie on a synthetic original, receive the completed Chinese reply and inspect its unchanged v1 source. Screenshots were guarded by a filter whose every displayed original was synthetic.

Real provider acceptance used only synthetic reading examples in the verified dedicated test account, with no saved Memory and current-card-only grants. Both Tormie and Pi completed a Chinese analysis of an English original, then an English contextual follow-up in the same discussion. The earlier originals were unchanged, exact source versions remained v1, and the authored follow-up text was retained. The final saved preference is Simplified Chinese. Tokens, account exports and screenshot files remain outside Git.

The compiled/installed Mac runtime and real provider calls are verified separately from physical-window interaction. Browser UI evidence is not physical native-window evidence. No Apple distribution or public release is included.

## Cloud analysis budget recovery

A real Tormie attempt failed with `provider_incomplete`: its configured 768-token budget was exhausted before visible text. DeepSeek's current API enables thinking by default and includes reasoning before final prose; see the [official thinking-mode documentation](https://api-docs.deepseek.com/guides/thinking_mode/). The failure remains recorded.

The existing private service now explicitly uses `TORMIE_AI_OUTPUT_TOKENS=4096`, within its existing supported bound. The separate 256-token capture-feedback cap is unchanged. No service source, model, credential, account binding, tool policy or schema changed. A private configuration copy and online SQLite backup were independently verified before activation; the backup was made standalone before read-only verification. The process received graceful SIGTERM only after active cloud work reached zero, and `/api/v1/health` returned 200 afterward.

Readback retained all 20,106 pre-existing immutable revision hashes; two additional revisions were present during concurrent activity. Database integrity passed. Remote Tormie completion readback matched the local reply text, confirmed the effective 4,096-token budget and completed both languages. The verified Chinese/English sample runs took 6.6 s / 0.7 s in that observation; these are not general latency guarantees. Rollback restores the saved private configuration and restarts the same service after active work finishes. No database restore is needed for this configuration-only change.
