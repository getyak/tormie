# Saved note links and text access

The MCP output module now imports the same URL builder as desktop Notes without loading the desktop menu. A link identifies an exact saved version. It grants no read access. A tool reading a selected source must also respect the selected text layer.

## Verification on December 21, 2026

The reviewed code was `2d10bb9e` against `44fa27c9`. Gitleaks 8.30.1 scanned 25 commits and reported no leaks (exit 0). The scan covers added Git content in this range. The authorization checks below exercise the output itself.

```sh
gitleaks git --log-opts='44fa27c9..2d10bb9e' --redact --no-banner .
node --test --test-name-pattern='legacy iOS|MCP saved-note links' \
  tests/server/card-tools.test.mjs tests/server/mcp-output-security.test.mjs \
  tests/server/record-text-layer.test.mjs tests/server/word-index.test.mjs
```

The four synthetic regressions passed with zero failures on Node 22.23.2. The same tests run in the canonical service and Web check via `tests/server/*.test.mjs`. A failed assertion fails that check.

- A save without read scope omits the link. Invalid IDs and versions cannot generate a link.
- A text chunk includes only the requested layer.
- Searching or counting a selected transcript excludes the written caption.
- When an edit makes a transcript equal to a caption, the next correction still preserves the original.

For a squash merge or a subsequent change, use the two current revisions for the scan. Neither check requires a production account or a provider call.
