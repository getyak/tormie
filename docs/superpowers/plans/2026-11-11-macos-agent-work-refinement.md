# Mac Agent work refinement implementation plan

> Execute in the existing isolated worktree. The owner approved the design and implementation on November 11. Use the executing-plans workflow and a fresh code reviewer before completion.

**Goal:** Make Agent identity, real task state and evidence easy to read without interrupting note capture.

**Architecture:** Extend the existing note feedback and discussion views. A small presentation module renders run summaries and exact source previews; existing approval, source inspection and verified-file actions retain their authority boundaries. No new task scheduler or data model is introduced.

**Stack:** Existing JavaScript, CSS, native details disclosures and Playwright Chromium/WebKit fixtures.

## Reference translation

The installed CrommaCode 0.2.8 was inspected locally. Its raised selected controls, adjacent identity/state and grouped work surfaces are the references. Its pixel world, global monospace typography and crowded navigation are not adopted. Inspection notes remain outside Git because installed-app evidence is not product source.

| Surface | Current problem | Concrete change |
| --- | --- | --- |
| Sidebar Agent rows | Names lack nearby task/connection state | Keep the existing avatar; add plain readiness text from actual local state |
| Selected navigation, recipient and settings controls | Selection has inconsistent flat fills | Shared white raised surface and restrained sage focus; no shadows on original notes |
| Note feedback | A reply preview hides its work and provenance in another pane | Compact work identity/state with Sources, Activity and Results disclosures |
| Tool approval | Finding the request requires opening the discussion | Direct Review tool call action uses the existing exact-argument approval dialog |
| Source inspection | Older source and current note can differ | Exact thread snapshot/version, explicit unavailable state, no substitution |
| Discussion | Status and evidence are scattered | Match work identity and group service receipts under Activity; keep answer text readable |

White #ffffff, field #f8f9f7, sage #e9efea, ink #202b25, secondary #62665f and focus #46664f remain the palette. System sans-serif remains the reading/UI font. Content stays left aligned on the existing note column. Raised surfaces indicate selection or a pending decision, rather than decoration.

## Implementation and verification

- [x] Add meaningful browser regressions for collapsed work, exact source inspection, approval access, retained focus/disclosures on streamed updates, and uncertain outcomes. Observe failure first.
- [x] Add a focused work presentation module and integrate note/discussion summaries. Keep existing result-reader and native artifact actions.
- [x] Apply shared control tokens to sidebar, Agent identities, selected recipients/tabs and settings. Keep the capture editor mounted and the reading typography unchanged.
- [x] Verify synthetic desktop/narrow-window screenshots, console health and actual interaction. Browser plugin is not available; use the repository's Playwright workflow.
- [x] Run check, server/Web tests and the bounded Mac suite; review the diff independently and resolve findings. Record executed and unperformed checks separately.

## Acceptance boundaries

Opening evidence does not dispatch a run or approve a tool. No fake online signal, elapsed-progress percentage, automatic historical processing or invented file result. Search evidence remains external data with a source URL. Interrupted or uncertain work never appears as completed. No deployment, provider request, private-account use or installed-app replacement is included.
