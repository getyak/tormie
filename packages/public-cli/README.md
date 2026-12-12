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

## Connect a local MCP host

Run `tormie mcp config` for the local executable and arguments. Configure the host to launch that process and inject its own token and expected UUID through the host's secret mechanism. Call `tormie_workspace_status`, then use the advertised search and exact read tools. The host may retain or send retrieved content according to its own settings.

Run `tormie doctor --json` to inspect version, executable and PATH offline. Revoke a grant in Developer access, then remove its local secret. Remove an npm global install with `npm uninstall --global @getyak/tormie`. See the [CLI guide](https://tormie.com/cli/) for release availability and setup.
