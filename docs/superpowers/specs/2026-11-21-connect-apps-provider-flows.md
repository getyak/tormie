# Connect Apps by provider workflow

GET-604 records the broader authorization lifecycle. This delivery covers discovery, provider-specific setup, and reuse from the directory on iPhone and in the Web Connections & Skills settings.

Grok's connector docs describe provider-hosted consent for private data, a custom MCP setup path, and separately managed public search. Tormie applies that distinction to the services it supports. A shared directory owns ordering, categories, icon keys, capability descriptions, and the action. A cosmetic redesign would leave the extra forms in place. A new gateway would duplicate the existing MCP and Gmail adapters.

- **Connect an account.** Gmail, Notion, Linear, and the optional Context7 account use the provider’s consent screen. The Context7 account uses the official OAuth endpoint for private documentation and account limits. Existing key-based connections and explicit legacy Bearer requests continue to use the original endpoint. Gmail reflects operator configuration and uses its existing action review.
- **Use a public source.** DeepWiki and Context7 Docs discover their public tools without a login or credential form. Concurrent default adds converge on one account connection. An Agent still needs its own tool grant.
- **Advanced setup.** GitHub takes an access token until Tormie has a registered OAuth integration. Operator tools and custom MCP have their own entry points. The catalogue describes what a service can do. Exact tools and action approval come from existing grants and action review.
- **Return and reuse.** Active connections lead back to management. When multiple accounts exist, the directory leads to the list so the user can identify the right one. Web opens provider consent separately to keep the workspace open. iPhone uses its existing validated browser handoff and foreground refresh.

The account catalogue is additive. Older clients keep their legacy routes and stored connections. The implementation uses the existing state, OAuth, and tool discovery routes. GET-604 tracks incremental scopes, refresh and error classification, and resuming the originating task after authorization.

## Verification

1. Exercise catalogue metadata, operator availability, legacy key compatibility, and concurrent credential-free creation in service tests.
2. Check Web presentation, provider handoff, and repeat selection against a synthetic service. Check iPhone catalogue parsing, lifecycle, and the simulator build.
3. Treat provider consent and real-device return as separate acceptance. Verify Context7 discovery against the published OAuth metadata.

Sources

[Grok Connectors](https://docs.x.ai/grok/connectors), [Grok tools](https://docs.x.ai/developers/tools/overview), [Context7 public setup](https://github.com/upstash/context7-vscode-extension), [Context7 OAuth](https://context7.com/docs/howto/oauth), [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp), [GitHub MCP host integration](https://github.com/github/github-mcp-server/blob/main/docs/host-integration.md).
