# Local Web AI readiness — November 14, 2026

Tracking: GET-561. Follow-up to GET-557 / PR #97.

## Account parity and runtime configuration

The owner confirmed that test accounts must have the same product capabilities
and normal permission flows as production accounts. Do not gate functionality
by a test email or artificially reduce the test environment to saving messages.
Account identities and data remain separate.

The independent local preview had been started with `TORMIE_AI_PROVIDER=none`.
Its three user messages were saved without requesting an AI run. The local
preview now uses the existing service's DeepSeek configuration. Only required
DeepSeek fields are forwarded to the preview process; unrelated credentials,
audio-provider configuration and production data are not copied. Credentials
remain outside source, client assets and evidence logs.

After the owner's confirmation, AI processing was enabled through the actual
Web Privacy controls against the current DeepSeek disclosure. Audio processing
remains off for this acceptance, as described in the confirmation. This is an
ordinary account preference, not a test-account capability restriction. Enabling
processing does not replay earlier messages or dispatch imported history.

## Brief greetings in shared conversations

The first real Web reply exposed an account-independent defect: every shared
conversation answer required note evidence, so a harmless greeting was replaced
with a note-access warning. The existing continuity design explicitly exempts
brief acknowledgements from fabricated citations.

The grounding boundary now recognizes a finite set of complete, neutral English
and Chinese acknowledgements. An arbitrary greeting prefix, short output or
model-provided classification cannot authorize other prose. Personal-history
or operation claims, appended text, links and unknown output retain the existing
fallback. Successful empty note searches still disclose the missing evidence.
All source, version, ownership and tool-permission checks run first.

The evidence state remains `unavailable` with a separate
`response_basis: brief_acknowledgement`; no note citations are invented. Partial
unverified output stays withheld until the complete answer passes validation.
The provider instruction names the supported short greetings. This correction
is shared server behavior, not a Web-only or test-account exception. It does
not open arbitrary general-knowledge or long-form replies without note evidence.

## Actual acceptance

A real DeepSeek request through the local Web composer returned **Hi! I'm
here.** after a new explicit `hi`. The run completed with no tool calls or source
records. Earlier messages were preserved, including the original three user
messages. All 5,028 notes and 203 original assets remain in the isolated local
realm; its browser session remains signed in. No historical note corpus was
sent to the provider.

An earlier independent synthetic provider probe also completed with zero source
records. Its polling harness initially omitted the run-response envelope; the
terminal receipt was corrected from that same persisted synthetic run, without
another provider request. Actual shared-conversation Web acceptance above is
separate from that preliminary probe.

Targeted regressions cover English/Chinese greetings, appended unsupported
claims, empty search evidence and withholding a safe streaming prefix before an
unsafe completion. Existing source/version/revocation checks remain intact.
Independent review and the normal complete PR checks remain merge gates.

This delivery changes shared server source and the local runtime. It does not
deploy the shared service, update installed clients, grant audio processing or
establish physical-device acceptance. Private identities, records, credential
material and operational paths remain outside Git.
