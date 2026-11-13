# Unified Connections and Skills — implementation and verification

Date: November 13, 2026. Owner-approved source implementation. This record distinguishes implementation, synthetic service evidence, installed-provider evidence and device acceptance. It does not claim production deployment, installed App replacement, TestFlight or physical-device acceptance.

## Delivered behavior

One account library owns remote MCP connections, passive reference links and immutable portable Skill instruction/resource packages. Workspace defaults and explicit per-Agent Custom/Conversation-only settings project transactionally into the existing permission executors. Existing grants do not automatically inherit new defaults. Exact schema hashes, workspace/Agent revisions and payload-bound retry receipts preserve the access the owner actually reviewed.

Pi receives scoped extension tools; installed Codex and Claude receive an isolated private MCP bridge. Portable Skill metadata is followed by explicit bounded instruction/resource reads. Vendor global tools and unrelated configuration are not inherited. A successful CLI login is separate from positive MCP initialize/catalog acknowledgment. Large catalogs use bounded list/describe/call discovery.

Mac, shared Web and native iPhone open the same account setup. Local MCP endpoints, credentials and workspace file permissions stay on their Mac. Host publication contains only safe names/hashes. A host selection explicitly opts in and pins the catalog; it becomes executable only for the matching canonical Mac Agent, while the actual local call intersects independently reviewed exact device permissions. Local setup is reachable from the Mac's unified destination.

Phone/Web calls retain the same account manifests and leased Mac identity. Account history, selected Skill reads, synthetic research, exact collection saves and connected actions use existing validators. An approval frees active execution capacity while retaining one bounded suspended runtime. A local action requires one account dispatch nonce and another live validation immediately before the physical call. Confirmed outcomes have an immutable recovery outbox; recovery sends receipts only and never resumes vendor reasoning or repeats an effect.

Next Send refreshes portable setup in the existing visible conversation. Fresh context boundaries remain intact. Model replay excludes obsolete capability-derived assistant messages; only admitted receipts are revalidated. Originals, drafts, visible history, exact source versions and already-dispatched outcome receipts remain inspectable.

## Execution guarantees

The shared service and application-controlled Pi turns validate admitted evidence before dispatch and before result admission. Vendor-controlled Codex/Claude internal loops cannot be intercepted before every private provider request: their guarantee is an invocation lease checked before startup, broker operations, final admission and at intervals bounded by five seconds. Observed revocation cancels the child; already-transmitted model context cannot be retracted.

Existing limits remain: 300 seconds per remote task, 170 seconds per local invocation, 90 seconds per approval, all bounded by the earliest remaining deadline. Waiting does not extend them. Unsupported script runners, missing resources/dependencies, offline Macs, stale schemas and unsupported services are explicit unavailable states.

## Verification

Final check totals and acceptance evidence are recorded below from the completed integrated runs. All fixtures, screenshots and provider requests use synthetic content in isolated workspaces. No private archive text is used. The registered product-qa entry verified the dedicated test account before a separate preview bundle was installed alongside it.

Local logs and synthetic acceptance receipts are outside Git at `/Users/xiongxinwei/.codex/outputs/tormie-unified-capabilities-20261113/`. No credential or account-specific administration link is part of this repository record.

Remote text transport also accepts at most four independent read requests in one serial batch, reducing vendor CLI cold starts. The complete batch is preflighted, each remaining call is re-discovered and checked before execution, and combined result admission stays bounded. Host-local, Gmail and reviewed operations cannot use this batch. For third-party tools, eligibility requires an exact automatic grant and the service's explicit read-only annotation; the annotation does not grant authority or prove the service's physical side effects.

### Confirmed runtime acceptance

| Path | Executed evidence |
| --- | --- |
| Service Tormie | Actual RunService/HTTP loop with deterministic synthetic model responses, a real SDK HTTP MCP service, exact note count, selected instruction body and referenced text resource. This is service/tool-loop evidence, not a live Tormie provider test. |
| Local Pi | Installed Pi 0.87.1 with an existing available `anthropic/deepseek-v4-flash` model; actual Mac account broker/tool receipts and both Skill layers. The unavailable Xiaomi default was not changed globally. |
| Local Codex | Installed Codex 0.161.0; actual MCP initialize/catalog acknowledgment, account research tool and both Skill layers through the full Mac app/broker. |
| Local Claude | Installed Claude Code 2.1.283; actual private MCP delivery, account research tool and both Skill layers through the full Mac app/broker. |
| iPhone simulator → Pi | Native sign-in and canonical Agent selection; a real provider returned after note stats, two exact Skill reads and the account research call. The native UI displayed the confirmed external result and all three synthetic markers. |
| Shared client → Codex/Claude on Mac | The same four actual reads completed through the leased remote broker and readonly serial batch. Codex completed in approximately 151 seconds; Claude in approximately 20 seconds. The earlier single-call-per-turn Codex attempt exceeded the unchanged 170-second limit and was correctly failed, then the batch optimization was verified successfully. |
| Shared configuration | Native-to-Web setup synchronization was observed with a synthetic reference. A later Web save retained the exact workspace tools/Skill and account-bound review. Native actual HTTP/model tests cover revisions, conflicts, schema re-review, host readiness, opt-in and disabling stale access. |

Physical iPhone execution was not tested. Production deployment, installed App replacement, TestFlight and public release were not performed. The preview bundle is separate from the registered product-qa App.

A final real Codex remote call selected only the synthetic Mac-local research service. The complete immutable review was approved, the original Mac reacquired execution capacity, the final dispatch check passed, and the physical synthetic MCP request executed exactly once. Its confirmed result and nonce-bound receipt returned to the shared conversation. Synthetic preview sessions were revoked and the isolated servers stopped after acceptance; retained artifacts contain synthetic data only.

Independent whole-branch review reproduced and resolved permission tuple drift, native schema consent, workspace consent races, scoped metadata counts, historical capability replay, MCP startup acknowledgment, remote lease observation, prepared-call approval bypass, result replay bounds, host dispatch races and confirmed-outcome recovery. The last conversation-continuity finding also has a regression: a clean post-revocation answer remains available to later sends while an explicitly tainted dependency remains excluded.

### Final checks

| Check | Result |
| --- | --- |
| `npm run check` | Passed: JavaScript/TypeScript, JSON, local entries and document links. |
| `npm test` | 1,336 total; 1,335 passed, zero failed, one existing owner-private resident-overlay test skipped because its exact private source was unavailable. |
| Full Mac suite | `node --test --test-concurrency=2 apps/macos-prototype/tests/*.test.mjs`: 690 passed, zero failed/skipped. |
| Native affected checks | `bash apps/ios/test-capabilities.sh`: 46 actual HTTP/model checks passed. This is the affected native capability suite, not a claim that every unrelated native test was rerun. |
| Native simulator build | `bash apps/ios/build.sh`: passed. Preview installed separately on the registered QA simulator. |
| Mac bundle | `bash apps/macos-prototype/build.sh ...`: passed; `codesign --verify --deep --strict` passed. |
| Fresh review | Original P1/P2 findings corrected; independent targeted checks passed. Final continuity regression passed with the current source. |

Intermediate full runs exposed two packaging/entry regressions: the Mac asset allowlist omitted its new device module, and the isolated card package fixture omitted its new history-admission helper. Both were corrected, focused real-client/package checks passed, and both complete final JavaScript suites above were rerun successfully. Intermediate RED and failure logs are retained beside final GREEN logs.

Source is committed on `codex/unified-capabilities-impl-20261113` in an isolated worktree. The existing working checkout and unrelated changes were preserved. No merge, push, deployment, App replacement or distribution is implied by these local commits.
