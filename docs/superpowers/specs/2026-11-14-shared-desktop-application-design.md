# One desktop application for Web and Mac

Linear: [GET-544](https://linear.app/getyak/issue/GET-544/share-the-desktop-workspace-between-web-and-mac).

Status: implementation direction under the owner's November 14 instruction to share capabilities, fix the architecture and render the same experience. The owner authorized execution; routine implementation choices below are the agent's decisions. Deployment and installed-app acceptance remain separately reported.

## Outcome

Web and Mac render one continuously mounted desktop application for Notes, capture, Tags, Agent navigation and the existing account destinations. The current Mac design is the visual reference. Common behavior includes continuous reading, editing, exact-version actions, original media, explicit Agent selection and durable drafts. Platform differences are explicit host operations.

## Approaches

1. Continue extracting HTML helpers. Small changes, but pagination, selection, saving and lifecycle still drift. Rejected because it does not meet the requested outcome.
2. Move the entire Mac application into Web and simulate its helper API. This couples the browser to local threads, files, native permissions and installation state. Rejected after independent architecture review.
3. Introduce a common application/controller with browser and Mac ports. Selected by the agent as the implementation of the owner's requested sharing. Keep existing secure transport and persistence, reuse existing account panels, and retain explicit Mac-only administration.

## Ownership

- `desktop-application.mjs` owns the persistent shell, navigation, Agent roster, page routing and disposal.
- `desktop-notes.mjs` owns scoped reading, cursor continuation, original cards, menu snapshots, inline edits and reading position.
- `desktop-capture-controller.mjs` owns the existing live Markdown editor, original attachments, explicit recipients, draft recovery and immutable save intent.
- A shared asset manifest supplies Web serving, offline shell and Mac packaging.
- Browser and Mac host adapters provide account-bound requests, WorkspaceDrafts/WorkspaceDelivery, original URLs, sharing, sign-out and optional native operations. They do not simulate each other's private backend.
- Existing `desktop-workspace.mjs` remains the shared conversation, source, Agent Space, settings and full capture implementation.
- Existing local Mac histories, file permissions, Harness configuration, receive rules and installation operations remain reachable from an explicit local-workspace entrance. They are not merged with account histories or silently uploaded.

## Contracts and preservation

Common state uses canonical account identity (`origin`, UUID, generation, optional workspace key), service records and credential-free service Agent contacts. The controller never consumes Mac private threads or a browser's auth state directly.

Original text and bytes remain immutable except explicit versioned edits. References remain unsent until a deliberate action. Account changes dispose/redact old controllers synchronously; late reads and frozen menus cannot enter a replacement account. IME, selection, drafts and mounted media survive ordinary refresh and page changes.

Save commits the frozen original to existing durable delivery before showing a local receipt. Explicit Save & ask retains separate exact-version feedback obligations for the deliberately selected Agents; it does not fabricate human messages. A crash or ambiguous response reuses original IDs and retry keys; capture never clears a newer draft. Restored drafts never dispatch AI automatically.

Pin and related-note reading are common device-level operations; native floating windows remain an optional host action. Browser links are owned HTTPS links to exact versions. Reminder lifecycle and system capabilities remain honestly described.

## Compatibility and rollout

The service advertises `desktop_application`. Updated browser and Mac entries activate the common application only with that contract. Existing older-service entry paths remain compatible. Late configuration discovery attaches capabilities without replacing already mounted writing; the next account open or reload adopts the common shell. This permits a complete backend/static release and rollback without database changes. Mac local-only workspaces retain their existing runtime.

No new framework, database, provider, account merge or permission expansion is introduced. No owner data is copied into testing. Existing browser outbox and Mac local pending work remain inspectable and are not deleted during activation.

## Acceptance

Both real entry integrations must invoke the same application/controller and resource manifest. Equal synthetic records, viewport and fonts must yield matching common typography, colors and spacing, with geometry within one CSS pixel. Screenshots are retained for inspection. Host-only controls and native window chrome are explicit differences. Test continuous reads beyond three pages, searches/tags and late responses, source-version menus, live writing and attachments, durable retry, edits/conflicts, account replacement, shared destinations and local Mac escape/return.

Run `npm run check`, `npm test`, relevant Mac tests and resource-graph checks. Record actual browser/native evidence and explicit limits. Independent review is required before merging.
