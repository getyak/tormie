# Mac Agent connections and direct conversations

Status: implemented in the local Mac preview; not a shared-service deployment or an iOS release.

The owner reported that installed Agents could not be connected and requested clicking any Agent to chat directly. The earlier Mac preview discovered Pi, Codex and Claude Code, but only Pi had an execution adapter. The discovery modal also hid its per-client buttons through a CSS rule.

## Behavior

Each installed client now has a visible setup entrance. Pi checks RPC; Codex and Claude Code check their existing sign-in without sending a model request. A checked sign-in is distinct from a verified reply. Each client works independently of Pi availability.

Creating an Agent opens an empty direct conversation. Sidebar and contact-list clicks reopen that Agent’s conversation. Agent details retains setup, Skills and pause controls. Opening only creates or reuses the empty thread; sending is a separate explicit action. Messages persist in the owning local workspace. Switching contacts retains separate unsent drafts. Each changed setup starts a conversation under its own revision; historical direct runs remain inspectable through Activity.

Direct chat creates no original note and attaches no fabricated source. Record invitations retain the exact version they started with. Tormie direct chat uses an isolated owned account conversation with no selected note references; its normal account context still applies. Pi retains its existing tools and approval broker. Card tools in direct chat have an empty selected-source scope unless the Agent already has an explicit library grant.

Codex and Claude Code support chat and selected instruction Skills in this continuation. File and service grants are rejected for these two adapters. Each invocation receives only its Tormie thread and preserved selected source, when one exists. It never resumes another CLI conversation. Codex uses a disposable private runtime with the existing authentication file linked for the invocation; global configuration, skills and session history are outside that runtime. Claude uses safe mode, explicit empty tools/MCP configuration and no session persistence. Authentication remains managed by the installed clients. Raw provider diagnostics are not exposed.

Completion requires both a successful terminal model event and a successful process exit. Stop terminates only the owned process group, retains partial text, and waits for settlement. Lost or failed results remain distinguishable from completed replies. Existing receipt, workspace generation and account boundaries remain in force.

## Verification

- Final Mac coverage: all 414 cases have passing evidence. A concurrent release run passed 405 and timed out on nine browser cases while host load exceeded 50; isolated reruns passed all 22 cases in those three files. Focused integration also passed 36 cases, and the earlier complete baseline passed 410/410.
- Repository suite: 837 passed, one existing skipped case, zero failed.
- Repository check: passed; native AppKit/WebKit bundle built successfully.
- Actual local Codex and Claude Code sign-in checks and synthetic model requests succeeded. The original Pi MiMo default returned 401 invalid-key; the already configured DeepSeek Flash returned a real reply. The installed preview uses an app-local `TORMIE_PI_MODEL_KEY` default for new Agents without changing Pi’s global settings. Pi direct chat then completed through the full helper, guard and model path without creating a note.
- In the native Mac window, created both contacts, sent synthetic messages, received completed replies, switched back to Codex and verified a second turn remembered the word from its own conversation. Command-Return sent the follow-up.
- Synthetic HTTP and browser checks cover no model dispatch on opening, no fabricated note, repeated-open reuse, message receipt deduplication, conflicting retry rejection, independent drafts and all visible setup buttons. Runner checks cover nonzero exit and acknowledged cancellation with partial text.

The original local preview bundle was updated after verifying its source had not changed, with its data location and service preserved and a rollback copy kept outside Git. Installed resources match the verified source and its code signature verifies.

No private account records or supplied archive were used for model verification. Dedicated synthetic local data and build artifacts remain outside Git. This does not establish physical iPhone behavior, public distribution, or Codex/Claude file and external-service tool support.
