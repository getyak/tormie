# Tormie product help

The hosted Tormie Agent has one read-only function, `tormie_help`. Its only argument is a public guide topic. An ordinary chat about supported platforms can call it directly.

```json
{"topic":"platforms"}
```

| Topic | What the answer can establish |
| --- | --- |
| [platforms](https://tormie.com/docs/#platforms) | Clients, public access, preview restrictions, OS requirements and companion dependencies |
| [notes](https://tormie.com/docs/#notes) | Capture, playback, transcription and finding an original |
| [chat](https://tormie.com/docs/#chat) | Discussions, exact versions and correction |
| [import](https://tormie.com/docs/#import) | Previewing and applying a flomo archive with the CLI |
| [capabilities](https://tormie.com/docs/#capabilities) | How to inspect Agent access and a private snapshot of selected operations for this request |
| [sync](https://tormie.com/docs/#sync) | Missing notes, service identity and pending saves |
| [privacy](https://tormie.com/docs/#privacy) | Processing settings, original material and account support |

## Answering product questions

Use the guide’s review date and link the matching section. For “Which clients can I use today?”, group by access. Use `availability.public_entry_count` and `availability.public_entry_points` for public access. The tool derives these fields from the shared platform rows. The total list also includes invitation-only builds, private previews and dependent apps. Do not claim feature parity. If someone asks what they previously wrote, use the authorized original or history instead. Never attribute a product statement to the owner without evidence.

The [implementation](../server/product-help.mjs) accepts no account selector, URL or free-text search. It performs no network calls or note reads. Only signed-in, tool-enabled interactive Tormie Chat can use it. Conversation-only, terminal, background, specialized research and edit modes stay separate. The current message can promote the tool. Otherwise `search_tools` can discover it in the `product` namespace. The model chooses whether to call it. A completed call appears in `run.tool_requests` with service `Tormie Docs`.

The capabilities topic adds a private `chat` field at execution. It lists admitted core Notes and Web operations and selected Gmail operations from the current Agent grant. An empty list means no matching operation was established for this request. It says nothing about other Agents, whether a provider is reachable, the installed client version or permission to skip review. Use connection setup for other providers. Never publish runtime grants in the static guide.

## Updating an edition

Edit [the public guide](../packages/knowledge/product-guide.mjs). Verify status, requirements, links and download artifacts before changing the review date. Check download copy and FAQ text alongside the shared status labels. Keep existing topic keys stable because they are also website fragments. Public copy must contain no private records, credentials or live workspace data.

The [website build](../apps/website/src/docs-pages.mjs) renders the guide as static HTML. The service bundles the same module. Each destination needs its own deployment to pick up an edit. Check the live website and compare the date, link and access values against an actual Chat receipt before claiming production parity.

Run the server product-help tests, the website docs tests and the website build. Check deep links and search at phone and desktop widths. A useful regression case is a conversation with a stale three-client description followed by a question about current availability.
