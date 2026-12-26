# Words in Library

## Built-in Space

Every existing and future account on a service advertising `note_words` gets **Library → Spaces → Words** on the shared Web and Mac desktop. It also opens at `?view=space&id=words`. Even a workspace without saved pages or notes can open the gallery and look up a spelling. No owner enrollment, account migration, page creation or pin is needed. The cover never contains a personal term.

Each active saved Space has a **Words** control in the host toolbar. It opens the same signed-in owner's live Notes view. **Back to space** reopens that saved Space. The host unmounts the page frame before displaying vocabulary. A page cannot read the index, include its terms in a preview, or request a Notes grant. The reader never writes the words into page content, state or history. The built-in view has no page revision, public URL or Trash action. A native iOS Space is outside this implementation.

The [Joplin Note Overview plugin](https://github.com/JackGruber/joplin-plugin-note-overview) shows the usefulness of turning a search into a reusable view. Saving a generated overview in every Space would duplicate personal terms and leave outdated copies in page history. Here every entry point reads the current authorization scope.

The initial ranking favors terms that recur across months, then days and distinct notes. Frequent sorts by distinct notes. A long pasted text cannot win by repeating a name 50 times. Rising compares the share of notes with the term over the last 30 local dates with the preceding 90, in percentage points. Both periods must contain notes, with at least two recent notes mentioning the term and a positive change. Lists require two matching notes. The chart scales each row over the last twelve months. The totals cover the authorized date range, including earlier months.

One record contributes one text layer. Written text takes precedence. A note without written text may use an existing derived transcript, marked as such in results. No audio processing starts here. Raw input, transcript and AI interpretation remain separate. A spelling can refer to more than one person. A count alone says nothing about someone’s preferences, relationships or mental state.

## Agent interface

These independent read tools share the Notes authorization boundary. Use them in any order as the question warrants. A general question can still use hybrid Notes search. Exact wording, unusual names and terms recurring over time benefit from these calls.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `tormie_notes_words` | `{"term":"误刷","timezone":"Asia/Singapore","timeline":true}` | Hits, distinct notes, days, active months, first and last day, share and change. The timeline counts notes per month. No previews. |
| `tormie_notes_words` | `{"sort":"recurring","contains":"一期"}` | Ranked candidate spellings containing the supplied fragment. Omit the filter for the whole ranking. |
| `tormie_notes_word_cards` | `{"term":"一期一会","sort":"oldest"}` | Matching versions, per-note counts, excerpts, coordinates, hashes and read arguments. |
| `tormie_notes_word_links` | `{"topic":"柬埔寨"}` | Literal counts and additional notes reached through vocabulary in the full direct set, including newer notes. |
| `tormie_notes_word_links` | `{"query":"关于旅行和阅读的记录"}` | Shared terms and candidate notes ranked by the sum of inverse document frequency weights. |
| `tormie_notes_word_links` | `{"seed":{"record_id":"<UUID>","version":1,"coordinate":"original_text"}}` | Candidates captured strictly before the seed. The seed must be an exact version in scope. |
| `tormie_notes_read` | Use an item's `read_args` | Inspect the cited version and layer. Follow the read continuation for more context. |

### Topic expansion

For a synthetic example, two Cambodia notes mention Phnom Penh. A ferry note mentions only Phnom Penh. Topic lookup counts the original spelling across every admitted card, then finds terms shared with cards outside those matches. A term receives more weight when several direct cards support it and it reaches more new cards. Terms common throughout the corpus receive less weight. Repetition inside one note contributes to mentions only. Each candidate appears once under its strongest connection. Later candidates on the same branch receive a rank discount to let other branches surface. The Agent can follow the ferry clue again if the connection holds up on reading.

This borrows the link between entities and source passages from [GraphRAG local search](https://microsoft.github.io/graphrag/query/local_search/) and the practice of refining a query with retrieved evidence from [DSPy multi-hop search](https://dspy.ai/current/tutorials/multihop_search/). The existing word index keeps discovery local, supports incremental edits and avoids model indexing on capture. The search Skill leaves interpretation and further exploration to the Agent. A shared spelling may connect unrelated people or events.

On a new Ask Agent question, the service tries a single supported spelling or a subject identified by Notes segmentation. It keeps the hybrid results and interleaves direct and connected passages. Native DSH can page through further hybrid matches and continue reads while the receipts fit its context window. Discovery previews already covered by a read of the same version, hash, layer and range can be omitted from the model request. The complete receipts remain inspectable. The Agent chooses further branches and checks third-level clues against the opening question. For ambiguous phrases or narrower grants it can use the available search and read tools directly. Exact quotations and the results-only path do not trigger automatic topic expansion.

### Query and seed ranking

Each shared term adds weight once per note. Rarer terms carry more weight. Nested matches of the same longer Chinese phrase do not each add weight. Within a group matching the same set of terms, divide the score by the note's position, newest first. This lets other topics surface early while keeping every candidate reachable. Pagination follows the combined order. Use the literal tools for a known spelling. The matched terms explain how a note was found. Read the original before making a claim about its meaning.

A saved card becomes usable as a seed without asking the model to read history at capture time. Opening **Related notes** prefers earlier word matches for a current card, then fills the remaining slots with existing keyword and tag matches, which may be newer. Historical versions retain the existing exact-seed retrieval. No new feedback, notifications, AI requests, profile updates or model access are triggered by Words.

The shared service exposes these tools to granted Agents and to MCP with `records:read` and a supporting server. Saved explicit grants keep their original selection. The CLI's narrower `knowledge:read` grant remains search and exact reads only. An Agent with only selected records sees only the selected versions. Active Notes filters, service exclusions and request exclusions apply before discovery. A filtered request builds its own temporary vocabulary. The service checks the eligible versions again after the worker returns and the broker checks live permission again. Tool results in an authorized conversation may be retained as part of the ordinary conversation and tool history.

## Updating and cost

* The [word index](../server/word-index.mjs) coalesces record events for 500 ms per owner. The [worker](../server/word-worker.mjs) runs on the account service, using its SQLite database in read-only mode. Nothing is sent to a model for indexing. Querying immediately after a save reconciles the current versions without waiting for the timer.
* The first visit or first record event after a cold start builds a vocabulary and postings. The in-memory cache holds terms, counts and exact version metadata, with no second persistent index. Restarts and eviction require rebuilding. An import with at least 100 changed notes and at least as many changes as cached notes can rebuild immediately.
* The latest full-owner manifest is reusable only while SQLite's local write count and external data version are unchanged outside a transaction. The service validates this again on return. Filtered and selected reads always get independent manifests. A worker cache miss retries with the authorized rows. The calendar cache changes with the owner index, timezone or local day.
* A warm refresh subtracts deleted, excluded or changed versions and scans added or changed bodies. Newly segmented spellings can enter the next ranking once they recur. Full phrase discovery refreshes on the next UTC date when dirty. The open Space checks a version token every five seconds while visible and idle. A manual refresh is always available.
* For terms missing from the dictionary in current full-owner reads, the worker uses the existing [SQLite FTS5 trigram index](https://www.sqlite.org/fts5.html#the_trigram_tokenizer) and the dedicated Han pair column to narrow candidates. Pending writes join the candidate set. The worker intersects it with the authorized manifest and verifies the actual spelling in the selected text layer using Aho-Corasick. Unindexable queries and historical or filtered grants fall back to scanning their authorized text. Keep hybrid search available for uncertain spellings and broader concepts.
* [Discovery](../packages/knowledge/word-stats.mjs) uses ICU segmentation, short delimited Han runs of two to four characters, and statistics for repeated two-to-six-character strings. It uses a stop list, minimum split pointwise mutual information and left and right context entropy. These are heuristics. Lookups normalize with NFKC and lowercase. They match Han substrings including overlaps, and whole Latin tokens. URLs and email addresses are skipped. No transliteration, phonetic matching or alias merging occurs.
* [BurntSushi/aho-corasick](https://github.com/BurntSushi/aho-corasick) 1.1.3 compiles the dictionary as a contiguous NFA with overlapping matches. The WebAssembly adapter batches per-pattern counts in Rust. A [JavaScript alternative](https://github.com/BrunoRB/ahocorasick) would avoid the Rust build step. The checked-in module lets the Node service use the requested Rust implementation without installing a compiler in production.

## Rebuilding and testing

### December 15, 2026 delivery

The Web and API release `20261215-words-418f7aa5ec60` contains 433 verified files. Its runtime manifest SHA-256 is `418f7aa5ec60ccf10ca2c0df347fe6c42bcef879a4ab2ab0d1713de4a3a595fe`. The release uses the previously deployed runtime (`7fb55a53db88`), the required Spaces changes from `54c43504`, and the Words changes. Other desktop and server work in the checkout stayed outside the release. The production packager includes the specific WASM module and its license. It refuses to build a matcher without those files.

The isolated release suite passed 92 checks. The WebKit gallery and Words tests also passed. The server rehearsal used two synthetic owners and exercised creation, counts, related notes, Trash and isolation with no model requests. The public service check used an authorized test workspace. The Web check used the matching static build with live requests and observed the open detail view updating after a save and removal. Cold browser network performance was not established. The final ranking check exercised a multi-topic query and a new saved seed on the public API. No production model evaluation, Mac binary update or iPhone release was performed.

The concurrent development checkout had five failures in the full suite. The two HEIC tests used a local libheif build without the required thread options. The other three Web failures concerned a review card and edit drafts. Those cases passed on the isolated release source.

The [Rust source](../packages/word-matcher/src/lib.rs) and lockfile are included. Use Rust with the wasm32-unknown-unknown target. The bundled module was built with Rust 1.100.1. Keep the [MIT notice](../packages/knowledge/word-matcher-MIT.txt) with the matcher.

```sh
rustup target add wasm32-unknown-unknown
(
  cd packages/word-matcher
  cargo test --locked
  cargo build --release --locked --target wasm32-unknown-unknown --target-dir target
  install -m 644 target/wasm32-unknown-unknown/release/tormie_word_matcher.wasm ../knowledge/word-matcher.wasm
)
node --test tests/server/word-index.test.mjs tests/server/word-space.test.mjs tests/server/card-tool-adapters.test.mjs
node --test tests/web/word-space.test.cjs apps/macos-prototype/tests/library-spaces.test.mjs
node scripts/benchmark-words.mjs
```

The benchmark creates a temporary synthetic account with 5,000 short notes. It measures service calls without HTTP, waiting for the timer, model time or writing the original notes. Timings depend on hardware, note length, vocabulary size and concurrent work.

## Optional offline report

The separate CLI report reads the signed-in account on demand. It writes private local files only. The owner must run it again to update a static export.

Use Node 22 or newer and a Tormie CLI with a current Notes read grant. Verify the intended origin and account with `tormie auth status`. Choose new files outside Git in a private directory. For example, with a synthetic workspace:

```sh
node scripts/word-space.mjs --origin https://api.tormie.com \
  --email reader@example.invalid --zone Asia/Singapore \
  --watch 一期一会 --watch 误刷 \
  --output "$HOME/Words.html" --csv "$HOME/Words.csv"
```

Supply an optional `--user-id` for an independently known account UUID. The runner compares the CLI's saved identity to the live session and pins the origin, email and UUID on each page. It stops if the account, visible total or advertised revision changes, or the cursor repeats. Older services do not expose a page revision. In that case the scan cannot detect every concurrent edit. Rerun on a stable snapshot for comparisons. The files are created with mode 0600 and never overwrite an existing file. The optional CSV contains all candidates. Both artifacts can reveal names and dates. Keep them private. A later deletion or source exclusion does not erase an existing export.

The [analysis module](../packages/knowledge/word-stats.mjs) also accepts a single authorized snapshot directly. Supply one current record per id with an absolute captured_at, text, and optional kind and meta. Filter permissions before calling it. Date calculations use local calendar days. Original text takes priority, with an existing derived transcript used when the original has no text. No past version, reply or generated summary is fetched.

```js
import { wordStats } from './packages/knowledge/word-stats.mjs';
import { renderWordSpace } from './packages/knowledge/word-space.mjs';

const stats = wordStats(records, { timeZone: 'Asia/Singapore', watch: ['一期一会'] });
const page = { title: 'Words', format: 'html', content: renderWordSpace(stats) };
```

## How to read it

* The denominator is the number of notes with nonblank text. Each note contributes at most once per term to a date, month or share. Hits count every matching start, including overlapping Han substrings. A normalized Latin word matches a whole token. NFKC and lowercase normalization apply. The tokenizer skips URLs and emails.
* The optional watch list accepts individual Han sequences or Latin words. A watched term can return zero. The default discovery threshold is four distinct notes. Discovery combines ICU segmentation, a stop list and two-to-six-character Han candidates. Candidates use minimum pointwise mutual information over splits and entropy on each side. These cutoffs are heuristics. They can admit fragments and omit rare names. A spelling does not establish identity, intent or importance.
* Recent movement compares the last 30 local dates including the report date with the preceding 90. It uses percentage points and requires both denominators. Charts scale each row independently. Check the counts for comparisons between rows.

## Static export compatibility

The output is a self-contained static HTML file with native disclosure elements and fragment navigation. It needs no script approval. On services advertising `library_pages`, the owner can import the file via [Library Pages](library-pages.md) or supply the page object to the existing create operation with a separate page write grant. A Notes read grant cannot save a page. A saved page has independent history and access controls. For future refreshes, update the same page with its expected revision after confirming the current identity and scope. Do not silently broaden source access.
