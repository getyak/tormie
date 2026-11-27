# Tormie CLI Beta

Tormie CLI reads and cites exact notes from your workspace. The package runs the platform-specific Rust `tormie` executable and includes a separate local `tormie-mcp` server. The npm launcher and MCP server require Node.js 22 or newer.

## Connect a terminal

Run `tormie setup` for the authorization steps or `tormie setup --open` to open Developer access in the browser. Create a knowledge-read token for this client in [Tormie Web](https://app.tormie.com/?settings=developer). The approval page shows the account, access and expiry. A token covers eligible notes across the account. Search filters narrow a query.

Store the token in your host's credential manager. Supply `TORMIE_TOKEN` and the approved `TORMIE_EXPECTED_USER_ID` to the Tormie process. Run `tormie auth status` to verify the workspace and grant. Keep the token out of command arguments, shell history and config files. The package connects to `https://api.tormie.com`.

```sh
tormie search --query "smaller experiment" --limit 5
tormie schema read
```

Pipe a selected search result's `read_args` as JSON into `tormie read --input-stdin`. Cite the returned record ID and version, and distinguish the original from the transcript. Continue from the returned cursor or read reference when the response is partial. Commands emit JSON on stdout and actionable errors on stderr.

## Chat with Tormie Agent

Open the terminal UI with `tormie chat` or `tormie tui`. It uses your workspace's Tormie Agent and stores turns in the shared conversation. Your account needs AI processing consent and a grant with `agent:run`, `messages:read` and `messages:write`. Conversations containing protected sources can require additional read scopes.

On macOS, run `tormie auth connect --access chat` while signed into the same workspace in the verified Tormie app. The terminal stores a separate chat grant in Keychain. This grant also reads records and Space references so the terminal can open conversations containing them. Use `tormie auth status --access chat` to inspect it and `tormie auth disconnect --access chat` to revoke it. An explicit `TORMIE_TOKEN` takes priority over the saved grant.

If the Mac app session is unavailable, supply an interactive session from your credential manager on stdin to `tormie auth connect --access chat --token-stdin`, with the intended service and workspace pinned. This stores only the separate chat grant.

```sh
tormie chat                              # Open the primary conversation
tormie conversations list                # Find a saved conversation ID
tormie chat --conversation-id "$id"      # Resume that conversation
tormie chat --new                        # Create a conversation on the first send
```

Type **/** to open command suggestions. Use **Up/Down** to select, **Tab** to complete and **Enter** to execute. Run `/help` or `/hotkeys` for the full list.

Use `/new [title]` to start a fresh conversation, `/resume [UUID]` or **Ctrl+P** to open a saved conversation, `/main` to return to the primary conversation, and `/rename <title>` to edit the title. Use `/status` to inspect the run, `/stop` to cancel it, `/refresh` to reload history, `/copy` to request copying the latest reply, and `/exit` to leave. `/retry` retries an unconfirmed send with the same message and key.

Press **Enter** to send and **Ctrl+J** to add a line break. Type `//exit` to send the literal text `/exit`. If you leave while a message is sending, reopen its conversation and check whether it was saved before sending it again.

## Connect a local MCP host

Run `tormie mcp config` for the local executable and arguments. Configure the host to launch that process and inject its own token and expected UUID through the host's secret mechanism. Call `tormie_workspace_status`, then use the advertised search and exact read tools. The host may retain or send retrieved content according to its own settings.

Run `tormie doctor --json` to inspect version, executable and PATH offline. Revoke a grant in Developer access, then remove its local secret. Remove an npm global install with `npm uninstall --global @getyak/tormie`. See the [CLI guide](https://tormie.com/cli/) for release availability and setup.
