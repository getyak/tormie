# DeepSeek web retrieval adapter

Status: server implementation and synthetic contract verification. No authenticated provider call, service deployment or production billing was performed for this change. Conversation approval, session ownership, Agent selection and the durable run ledger remain the responsibility of the host tool runner.

## Provider contract

DeepSeek provides independent JSON retrieval APIs. Tormie calls `POST https://api.deepseek.com/v1/tools/search` or `/v1/tools/fetch` with its server-only `DEEPSEEK_API_KEY` as a bearer credential. It does not start DeepSeek Harness, call an auxiliary model, forward cookies or use the conversation model's custom base URL. The adapter ignores custom web endpoint fields and rejects API redirects. See the official [Search and Fetch guide](https://api-docs.deepseek.com/guides/search/), [Search schema](https://api-docs.deepseek.com/api/search/) and [Fetch schema](https://api-docs.deepseek.com/api/fetch/).

The current Harness provider implements the same direct requests. Its source was inspected at commit [`e8f7b93a344964de3dca1ace9e72b6e4d6de87cb`](https://github.com/deepseek-ai/deepseek-harness/tree/e8f7b93a344964de3dca1ace9e72b6e4d6de87cb/packages/web/web-deepseek-api). Current Harness profiles use the Search API and anonymous local HTTP fetch by default; this Tormie adapter explicitly uses the hosted Fetch API. It does not claim to reproduce every Harness default.

The public guide checked on November 11, 2026 lists Search and Fetch at **USD 0.75 per 1,000 successful requests each**. Empty searches and failures are not billed. It lists account-wide Search at 100 requests/second and Fetch at 25, with an additional unspecified Fetch domain limit. Harness's provider still defaults to a conservative 5 searches/second; that plugin setting is separate from the currently documented account quota. A Tormie search call can send up to three separate billable searches. Provider pricing and limits can change; the linked guide owns those values.

## Configuration and host interface

`TORMIE_WEB_SEARCH_ENABLED=true` (or `1`) explicitly enables discovery. As of December 22, 2026, the official DeepSeek provider with its standard endpoint and a usable key enables both tools by default. This path requires a permission decision for external requests, including owner-typed terms. Set `TORMIE_WEB_SEARCH_ENABLED=false` or `0` to opt out. Custom model endpoints have no implicit web access. `TORMIE_WEB_SEARCH_TIMEOUT_MS` defaults to 15,000 and accepts 100–60,000. Configuration stores these under `config.web_search = { enabled, key, timeout_ms }`; only availability may be exposed to clients. A missing or malformed key keeps the tools unavailable. No private Harness credential store is read, and no new account or credential is created.

`new WebSearchTools({ config, fetchImpl })` exposes `available`, `searchTools(user, agent, query, limit)`, `toolPolicy(user, agent, name)` and `invokeTool(invocation)`. The connection identifier is `WEB_CONNECTION_ID = 'tormie-web'`. Discovery is local and returns common tool descriptors with `generation: 1` and a hash of the tool name and input schema. Both tool policies always have `auto_approved: false`.

Invocation requires `user`, `agent`, a bounded `key`, the exact `name` and `arguments`, and `approved: true`. Optional `expected_generation` and `expected_schema_hash` must match. `require_auto_approved: true` is denied. Actor strings are not authentication: the host must verify the originating session and owned Agent before invoking the adapter. The key is not sent upstream and is not an upstream idempotency guarantee. The host must persist dispatch state and avoid replaying sent requests. There is no automatic retry or provider fallback.

## Tool inputs and returned evidence

`web_search` takes `{ queries: string[] }`: one to three non-blank queries, each at most 128 Unicode code points. Unknown arguments are rejected. Exact duplicate strings are collapsed. Each query sends `{ query, count: 5, need_content: false }`; the adapter omits `ori_question`, localization and all historical conversation or record context. Search queries still leave Tormie after their exact approval.

The search result is `{ kind: 'web_search', provider: 'deepseek', external_data: true, retrieved_at, sources, truncated }`. Each source retains the provider's exact `url`, `title` and nullable publication `date` as `published_at`. `snippet` is the short display excerpt; `summary` is the longer model excerpt. Both are external data, not user records or instructions. They are not evidence of an original page being fetched in full. The provider returns no citation identifiers, so answers should cite the relevant returned URL and title. The fetch tool is a separate explicit operation when full page content is needed.

Multi-query sources are merged round-robin in input order, deduplicated by exact URL and limited to five. Snippets are capped at 240 UTF-8 bytes and summaries at 600. Titles above 512 bytes are omitted with their source rather than changed. The whole result is at most 5,600 serialized JSON bytes; skipped or shortened material sets `truncated: true`. The host should preserve this typed object rather than cut its serialized text.

`web_fetch` takes `{ url: string }` and returns `{ kind: 'web_fetch', provider: 'deepseek', external_data: true, retrieved_at, url, title, content, truncated }`. `content` is Markdown. The requested URL and exact title are preserved; body text is bounded to the same total output budget. A title above 512 bytes is a provider error. The API does not report a final redirected URL, target HTTP status, page publication time or extraction completeness. A successful API status must not be presented as evidence of any of those facts.

## Network and error boundaries

URLs must be public HTTP(S), at most 2,048 characters and free of embedded credentials. Private, loopback, link-local and other reserved IP literals are rejected, including normalized numeric IPv4 and IPv4-mapped IPv6 forms. Single-label and reserved local hostnames are rejected. Common credential parameters and signed-link markers in query strings or fragments are denied. This cannot identify every possible access-bearing URL; the approval display remains necessary.

Tormie contacts only the official API. Its URL checks are syntactic and do not attest where a hostname resolves in DeepSeek's network. DeepSeek performs target retrieval, DNS and target redirect enforcement under its own documented Fetch security policy. The adapter cannot pin those remote target addresses and does not claim complete target-DNS verification. It supplies neither a client cookie nor a target authentication header.

Provider responses are streamed under a 1 MiB ceiling before JSON decoding. Invalid source URLs, malformed fields, oversized responses, redirected API responses and HTTP failures become a static `web_provider_error`. Provider error bodies, thrown transport messages, credentials and private query text are never included in errors. Timeout and cancellation use `web_timeout` and `web_cancelled`; they abort pending work, do not retry, and cannot prove that a previously sent request was unbilled. Failed batches cancel their sibling searches and do not return partial sources.

## Verification

The contract tests use synthetic provider responses and no network or private records. They cover default-off configuration, local discovery, schema changes, exact approval, fixed endpoint/authentication, source provenance, query merging, serialized output limits, unsafe URLs, malformed provider data, response-size limits, timeout and cancellation. The first configuration test failed before configuration and the module existed; the retrieval tests then failed before their methods were implemented. Later credential-URL and unfinished-stream cancellation regressions failed before their respective fixes.

The focused suite passed all 13 tests. Both changed JavaScript files passed `node --check`, and the scoped diff passed `git diff --check`. `npm run check` passed during integration. The broader test run was stopped at the integrating host's request while other files were still changing; it is not a complete-suite acceptance result.

Run the focused suite with `node --test tests/server/web-search.test.mjs`, followed by the repository's `npm run check` and `npm test`. Passing synthetic checks does not establish provider availability, live billing, deployment, native rendering or physical-device acceptance.
