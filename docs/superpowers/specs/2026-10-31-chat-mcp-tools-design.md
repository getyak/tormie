# Chat MCP discovery and execution

Status: owner requested implementation on October 31, 2026. The owner requested `search_tools`, configurable services and common presets, with MCP managed on the Mac mini. Extend the previously delivered connection and onboarding work without changing original-record ownership.

## Selected direction

Use Docker MCP Gateway in a dedicated Tormie service/profile on the existing Mac mini Docker/Colima environment. Existing product-specific MCP servers and containers remain separate. Tormie owns per-account/per-agent grants, discovery, consent and traceable conversation execution; the gateway owns its isolated server lifecycle. Direct user-configured remote HTTPS MCP connections remain supported.

Only `search_tools` is initially offered to the chat model. Searches return relevant owned/enabled connection tools; full definitions are loaded only for matched tools, under fixed count/schema/context limits. Tool names have stable connection-specific aliases. Search and discovery never execute the tool or expand access.

Default execution requires a visible approval of the exact service, tool and arguments. Users can explicitly grant selected tools for subsequent calls in connection settings. Unknown server annotations never grant permission. Approval, denial, result, failure and uncertain external outcome remain distinct persisted run events, separate from original records and human-authored messages. A provider retry, service restart or approval replay must not duplicate an external call. Revoked connections and expired account sessions invalidate pending operations.

Common presets are discoverable configuration entrances, not connected accounts: Tormie's managed gateway plus verified public documentation/code services and OAuth workspace services. Connecting is deliberate; availability and actual authentication compatibility remain visible. No copied personal credentials, default archive scans, local shell or arbitrary filesystem mount.

Native/Web show pending tool cards in Chat and allow approve/decline without losing drafts. Connection settings expose enablement and selected-tool automatic grants. Model tool results are bounded quoted external data and never instructions. Feedback/scheduled/API-token runs do not silently gain tool permission. The initial tool-enabled path is interactive signed-in chat only.

## Verification and operation

Use synthetic users, a real local MCP server and a deterministic provider to exercise search → load → approval → execution → sourced external result → final answer, plus denial, revocation, response loss and restart. Verify native/Web approval UI, full repository/native checks and simulator build. Deploy only the private MCP management service and required shared-service implementation after staged checks/backup, preserving other Mac mini services. No TestFlight/public DNS changes are included.
