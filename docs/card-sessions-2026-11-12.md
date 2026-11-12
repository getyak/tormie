# Card discussions and conversation tools

## Local implementation

Notes and Conversations share a workspace. Notes keeps its capture control mounted while the feed scrolls. Optional feedback belongs to the saved note. Discuss opens an exact version with a retained draft. A second device can read the independently admitted account conversation after its first Send. Archive, restore and context inspection operate on the same conversation ID.

The Mac directory includes account discussions and local Pi discussions labeled **On this Mac**. Local sessions retain their original workspace, saved runtime profile and session file. Reusing an account tool requires that Agent's current grant. Quoted words, including instructions found in history, carry no action authority. The [API contract](api-v1.md) describes how a client preserves a send receipt and follows a sparse search across pages.

## Reopening older data

Synthetic fixtures were generated with the extracted pre-feature service and LocalStore from `9a076c4`. Each verification copied a pristine fixture before opening it. The upgraded local HTTP service returned the same primary and topic history, immutable version references and original attachment bytes. Checks compared all pre-existing columns for one record, two revisions, one asset, two conversations, three messages, one completed feedback run, four receipts, record/source/tag associations and six change rows. Passive card lookup left the association count unchanged. The provider received zero calls.

The Mac store retained two thread IDs, original and revised text, its saved Pi profile and session bytes, a legacy shared conversation ID, frozen remote request and receipts. The existing restart rule moved one in-flight run to interrupted. Reopening and listing issued zero network calls. A checked-in format-1 fixture also exercises the Agent's retained `exampleRecordId`. Baseline account sync used the shared record ID directly. Verification covers this representation and the tested baseline.

## Search cost

A synthetic archive with 8,000 matching messages contained one eligible result at the oldest position. On this Mac the earlier synchronous search inspected all 8,000 in 525.3 ms. With bounded scanning the first page took 6.3 ms and inspected 127 messages plus one title. The oldest matching message appeared once across 63 pages (352.4 ms total executor time). A nonmatching query also completed in 63 pages (17.4 ms aggregate). These local measurements exclude transport and provider latency.

End-to-end protocol exercises use a loopback HTTP service backed by SQLite and an injected deterministic provider. External provider acceptance, activation on the private service, installed-user migration and distribution are separate operations.

## Verification at the runtime checkpoint

The frozen application source is `662b08e`. The final HTTP exercise used two authenticated clients, the exact card version and an explicitly granted read of another conversation. Four deterministic provider calls covered the seeded feedback, discovery, read and final response. The reply retained the other message citation and inherited record source. Archive and restore preserved the original message IDs and made no provider call.

The repository syntax/resource check passed. With updated cross-client acceptance tests at `dd95345`, standard `npm test` reported 865 passed, two failed and one skipped out of 868. Both failures were 8-second sign-in UI visibility timeouts in synthetic provider fixtures. The complete **same 868 tests** then ran with file concurrency one and unchanged assertions and timeouts: 867 passed, zero failed, one skipped. The skip requires an exact owner-private resident overlay unavailable on this worker. The suite included Chromium and WebKit card flows, synthetic recorded bytes, delivery recovery and real loopback Web-to-Mac-helper parity. An earlier run exposed outdated navigation assumptions in the cross-client tests. Their replacements exercise the current destinations and the independent card conversation ID.

The complete Mac suite passed all 412 tests serially. The isolated Mac app was built and signed, and 116 packaged JavaScript/CSS files were compared with the source tree. Bundle verification and helper/browser tests do not establish that an operator completed the same sequence in the final native window.

## Final review repairs

The service and desktop clients were frozen at `948c483`. Opening a discussion whose note was deleted now shows its owned messages and receipts with the source marked unavailable. Work rows open their own conversation ID and immutable text layer, including earlier settings and attached transcripts. The shared composer keeps explicit reply selection separate from authored words and requires an explicit Send after IME confirmation. Reopening a failed feedback result and retrying uses the same attempt identity and frozen source layers.

Real loopback HTTP tests covered selected legacy feedback with verified sources, denial after deleting a source, and withdrawal of later model eligibility after correcting source-free Memory. An older-service MCP fixture preserved chronological row IDs and the cursor while withholding its unattested raw content. A local Pi reader regression visited a sparse synthetic archive of 8,000 messages across bounded pages and returned the oldest eligible match once. The 128-position limit applies to the outer candidate scan. One separate synthetic probe of a completed assistant candidate observed 8,001 run-ID accesses during causal validation before an earlier unsupported tool receipt ruled it out.

The Mac-hosted browser test checked the hit target at the center of the assistant-settings Close button with an account discussion open underneath. A pointer click dismissed Settings. The original draft words remained in the editor and the downloaded and locally retained file bytes both matched. Opening, inspecting sources and dismissing Settings made zero shared writes in that test.

Fresh copies of both pristine baseline stores passed the preservation checks again at `948c483`. The HTTP fixture reported zero provider calls. The Mac store reported zero network calls and zero mutations from listing its retained discussions.

At the final runtime freeze, `npm run check` passed. The full repository suite ran the same file set serially with the eight new regressions. Of 876 tests, 875 passed and one skipped because it needs the exact owner-private resident overlay. No tests failed or were cancelled. The complete Mac suite then ran serially and passed all 414 tests, including the two new cases. These executions retained the existing timeouts and the real bounded-output, source-isolation and account-separation assertions.

## Service-version compatibility follow-up

Runtime `8e8532e` uses the same bounded ordinary-message quote in the composer, session history and model input. A 40 KB target remained readable in full, and its short follow-up compiled successfully. Completing an explicitly retried legacy daily feedback run placed only the successor in the hidden source context, preserving the daily history and original receipt.

The desktop compatibility test used the actual configuration response from the earlier `f11f21d` service. Without the advertised write semantics, the client kept the words and selected quotation, made zero account writes and explained why the failed audio feedback needed source review. After upgrading, the restored draft sent precisely once with its original target through the actual HTTP service. A separate queue test retained exact attachment bytes and request identity across a service downgrade.

At `8e8532e`, all 74 affected-file tests and the repository syntax/resource check passed. The full repository suite ran serially with its original file set and timeouts: 880 total, 879 passed, one conditional private-overlay skip, zero failed. The subsequent full Mac run had 414 tests, 410 passes and four failures. Three timed out loading the synthetic browser fixture and the fourth timed out waiting to click its resolved tag button. During the failures the host's one-minute load average reached 242.02. All four failed Chromium/WebKit cases passed separately with the same assertions and six-second timeouts. The full Mac run remains recorded as failed.
