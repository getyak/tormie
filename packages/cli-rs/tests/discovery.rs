use std::collections::HashSet;
use std::process::{Command, Output, Stdio};

use serde_json::{Value, json};

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_tormie-native"))
        .env_clear()
        .args(args)
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

fn data(args: &[&str]) -> Value {
    let result = run(args);
    assert!(
        result.status.success(),
        "{args:?} {}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(result.stderr.is_empty());
    serde_json::from_slice(&result.stdout).unwrap()
}

#[test]
fn every_discovered_command_has_a_real_offline_schema() {
    let catalog = data(&["help", "--json"]);
    assert_eq!(catalog, data(&["agent", "guide"]));
    let mut seen = HashSet::new();
    for row in catalog["commands"].as_array().unwrap() {
        let name = row["command"].as_str().unwrap();
        assert!(seen.insert(name), "duplicate {name}");
        let mut args = vec!["schema"];
        args.extend(name.split_whitespace());
        let entry = data(&args);
        assert_eq!(entry["command"], name);
        assert_eq!(entry["effect"], row["effect"]);
        assert!(entry["description"].is_string(), "{name}");
        assert_eq!(entry["required_scopes"], row["required_scopes"]);
        assert_eq!(entry["input_schema"]["type"], "object", "{name}");
        assert!(entry["flags_schema"]["properties"].is_object(), "{name}");
    }
    for name in [
        "notes browse",
        "import",
        "import flomo",
        "notes import",
        "library pages read",
    ] {
        assert!(seen.contains(name));
    }
}

#[test]
fn cli_fields_follow_the_parser_without_changing_json_payloads() {
    let context = data(&["schema", "context"]);
    assert_eq!(context["default_command"], "context get");
    assert_eq!(
        context["flags_schema"]["properties"]["format"]["default"],
        "json"
    );
    assert_eq!(
        data(&["schema", "import"])["required_scopes"],
        json!(["records:read", "records:write"])
    );
    assert_eq!(
        data(&["schema", "harness"])["conditional_scopes"][2]["scope"],
        "agent:run"
    );
    let entry = data(&["schema", "notes", "search"]);
    assert_eq!(entry["flags_only"], true);
    assert_eq!(entry["input_schema"]["required"], json!(["q"]));
    assert_eq!(
        entry["input_schema"]["properties"]["limit"]["type"],
        "integer"
    );
    let auth = data(&["schema", "auth", "connect"]);
    assert_eq!(
        auth["flags_schema"]["properties"]["access"]["enum"],
        json!(["read", "chat"])
    );
    let workspace = data(&["schema", "agent", "workspace", "files"]);
    assert_eq!(
        workspace["flags_schema"]["properties"]["agent"]["before_subcommand"],
        "files"
    );
    let msg = data(&["schema", "messages", "create"]);
    assert_eq!(msg["when_request_ai"]["effect"], "provider_run");
    assert_eq!(data(&["schema", "tui"])["command"], "chat");
    let args = data(&["schema", "conversations", "search"]);
    assert_eq!(
        args["input_schema"]["properties"]["q"]["aliases"],
        json!(["--query"])
    );
    assert!(data(&["schema", "notes", "import"])["line_schema"].is_object());
    let names = data(&["schema", "notes"]);
    assert!(
        names["commands"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["command"] == "notes create")
    );
}

#[test]
fn space_actions_have_precise_offline_permissions_and_help() {
    let family = data(&["help", "space", "--json"]);
    assert_eq!(family["commands"].as_array().unwrap().len(), 9);
    assert_eq!(family, data(&["schema", "library", "pages"]));
    for action in [
        "list", "read", "history", "create", "update", "state", "delete", "restore", "rollback",
    ] {
        let entry = data(&["schema", "space", action]);
        let write = !matches!(action, "list" | "read" | "history");
        assert_eq!(entry, data(&["help", "library", "pages", action, "--json"]));
        assert_eq!(entry["effect"], if write { "write" } else { "read" });
        assert_eq!(
            entry["required_scopes"]
                .as_array()
                .unwrap()
                .contains(&json!("pages:write")),
            write
        );
        assert_eq!(
            entry["flags_schema"]["required"]
                .as_array()
                .unwrap()
                .contains(&json!("key")),
            write
        );
        assert_eq!(entry["input_schema"]["additionalProperties"], false);
        assert!(entry["example"].as_str().unwrap().contains(action));
    }
    let update = data(&["schema", "space", "update"]);
    assert_eq!(
        update["input_schema"]["required"],
        json!(["id", "expected_revision"])
    );
    assert_eq!(
        update["input_schema"]["properties"]["expected_revision"]["minimum"],
        1
    );
    let flag_help = run(&["space", "update", "--help"]);
    let help = run(&["help", "space", "update"]);
    assert!(flag_help.status.success() && help.status.success());
    assert_eq!(help.stdout, flag_help.stdout);
    assert!(String::from_utf8_lossy(&help.stdout).contains("--expected-revision"));
}

#[test]
fn context_pages_bounds_match_the_documented_payload_and_parser() {
    let payload = data(&["schema", "context", "get"]);
    assert_eq!(payload["input_schema"]["properties"]["pages"]["minimum"], 1);
    assert_eq!(payload["input_schema"]["properties"]["pages"]["maximum"], 5);
    let flags = &payload["flags_schema"]["properties"]["pages"];
    assert_eq!(flags["minimum"], 1);
    assert_eq!(flags["maximum"], 5);
    assert_eq!(flags["default"], 1);
    for (name, key, expected) in [
        ("byte_budget", "minimum", json!(2048)),
        ("byte_budget", "maximum", json!(32768)),
        ("query", "maxLength", json!(500)),
        ("task", "maxLength", json!(1000)),
        ("limit", "maximum", json!(20)),
    ] {
        assert_eq!(
            payload["flags_schema"]["properties"][name][key],
            expected,
            "{name}.{key}"
        );
    }
    let parent = data(&["schema", "context"]);
    assert_eq!(parent["flags_schema"]["properties"]["pages"]["minimum"], 1);
    assert_eq!(parent["flags_schema"]["properties"]["pages"]["maximum"], 5);
    assert_eq!(parent["flags_schema"]["properties"]["pages"]["default"], 1);
    for value in ["0", "6"] {
        let result = run(&["context", "--pages", value]);
        assert_eq!(result.status.code(), Some(2), "pages={value}");
        let json: Value = serde_json::from_slice(&result.stderr).unwrap();
        assert_eq!(json["error"]["message"], "Invalid value for `--pages`.");
    }
    for value in ["1", "5"] {
        // Accepted by the parser: the next error is a flag conflict, never an invalid page count.
        let result = run(&["context", "--pages", value, "--token-stdin", "--input-stdin"]);
        assert_eq!(result.status.code(), Some(2), "pages={value}");
        let json: Value = serde_json::from_slice(&result.stderr).unwrap();
        let message = json["error"]["message"].as_str().unwrap();
        assert!(message.contains("--token-stdin"), "pages={value} {message}");
    }
}

#[test]
fn invalid_spaces_stop_before_connecting_or_echoing_user_data() {
    let id = "3386f95c-1935-44a8-9681-e4448c49622d";
    let cases: &[&[&str]] = &[
        &[
            "space",
            "read",
            "--id",
            id,
            "--input",
            r#"{"id":"synthetic-private"}"#,
        ],
        &["library", "pages", "read", "--token-stdin", "--input-stdin"],
        &["space", "history", "--id", id, "--key", "bad"],
        &["space", "list", "--limit", "11"],
        &[
            "space",
            "delete",
            "--id",
            id,
            "--expected-revision",
            "0",
            "--key",
            "test",
        ],
        &["space", "delete", "--id", id, "--expected-revision", "2"],
        &[
            "space",
            "update",
            "--id",
            id,
            "--expected-revision",
            "2",
            "--key",
            "test",
            "--find",
            "synthetic-private",
        ],
        &[
            "space",
            "state",
            "--id",
            id,
            "--expected-revision",
            "2",
            "--expected-state-revision",
            "0",
            "--state-json",
            "[]",
            "--key",
            "test",
        ],
        &[
            "space",
            "restore",
            "--id",
            id,
            "--key",
            "bad key",
            "--expected-revision",
            "3",
        ],
        &["schema", "space", "synthetic-private"],
    ];
    for args in cases {
        let result = run(args);
        assert_eq!(result.status.code(), Some(2), "{args:?}");
        assert!(result.stdout.is_empty());
        let error: Value = serde_json::from_slice(&result.stderr).unwrap();
        assert_eq!(error["error"]["code"], "invalid_arguments");
        assert!(!String::from_utf8_lossy(&result.stderr).contains("synthetic-private"));
    }
}

#[test]
fn compact_index_keeps_permissions_and_omits_large_schemas() {
    let compact = run(&["agent", "guide", "--compact"]);
    assert!(compact.status.success());
    assert!(
        compact.stdout.len() < 10 * 1024,
        "index size {}",
        compact.stdout.len()
    );
    let parsed: Value = serde_json::from_slice(&compact.stdout).unwrap();
    assert_eq!(parsed, data(&["help", "--json", "--compact"]));
    let full = data(&["help", "--json"]);
    let index = parsed["commands"].as_array().unwrap();
    assert_eq!(full["commands"].as_array().unwrap().len(), index.len());
    for (row, original) in index.iter().zip(full["commands"].as_array().unwrap()) {
        for key in [
            "command",
            "aliases",
            "effect",
            "required_scopes",
            "conditional_scopes",
            "alternative_scopes",
            "default",
            "dry_run_scopes",
            "required_flags",
            "sensitive_output",
            "sensitive_output_flag",
        ] {
            assert_eq!(row[key], original[key]);
        }
        assert!(row.get("input_schema").is_none());
    }
    let attachment = data(&["schema", "attachments", "download"]);
    assert_eq!(
        attachment["flags_schema"]["properties"]["version"]["flag"],
        "--version"
    );
    let ask = data(&["schema", "ask"]);
    assert_eq!(
        ask["flags_schema"]["allOf"][0]["oneOf"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn agent_guide_distinguishes_grant_alternatives_from_extra_access() {
    let catalog = data(&["agent", "guide", "--compact"]);
    let entries = catalog["commands"].as_array().unwrap();
    for entry in entries {
        let name = entry["command"].as_str().unwrap();
        if !matches!(name, "search" | "read" | "context get" | "add") {
            assert!(entry.get("alternative_scopes").is_none(), "{name}");
            continue;
        }
        let mut args = vec!["schema"];
        args.extend(name.split_whitespace());
        let schema = data(&args);
        for key in [
            "required_scopes",
            "conditional_scopes",
            "alternative_scopes",
            "default",
        ] {
            assert_eq!(schema[key], entry[key], "{name} {key}");
        }
        match name {
            "search" | "read" => {
                assert_eq!(entry["required_scopes"], json!(["records:read"]));
                let grant = &entry["alternative_scopes"][0];
                assert_eq!(grant["scope"], "knowledge:read");
                assert_eq!(grant["exclusive"], true);
                assert_eq!(grant["capability"], "cli_knowledge_read");
                assert!(
                    grant["when"]
                        .as_str()
                        .unwrap()
                        .contains("without an Agent selector")
                );
            }
            "context get" => {
                assert_eq!(entry["required_scopes"], json!(["records:read"]));
                let condition = &entry["conditional_scopes"][0];
                assert_eq!(condition["scope"], "space:read");
                assert!(
                    condition["when"]
                        .as_str()
                        .unwrap()
                        .contains("--include-memory")
                );
            }
            "add" => {
                assert_eq!(entry["default"], "write");
                assert_eq!(entry["required_scopes"], json!(["records:write"]));
                assert_eq!(entry["dry_run_scopes"], json!([]));
            }
            _ => unreachable!(),
        }
    }
}
