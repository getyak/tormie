use std::io::Write;
use std::process::{Command, Output, Stdio};

fn run(args: &[&str], input: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_tormie-native"))
        .env_clear()
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn batch_preview_is_offline_and_reports_original_input_lines() {
    let output = run(
        &["notes", "import", "--input-stdin"],
        "\n{\"text\":\"original  text\\n\\n  next\"}\n",
    );
    assert!(output.status.success());
    let preview: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("JSON preview from the real CLI");
    assert_eq!(preview["dry_run"], true);
    assert_eq!(preview["validated"], 1);
    assert_eq!(preview["lines"], serde_json::json!([2]));
}

#[test]
fn unknown_creation_flags_fail_before_authentication() {
    let output = run(
        &[
            "notes",
            "create",
            "--text",
            "synthetic",
            "--caputred-at",
            "2026-11-27",
        ],
        "",
    );
    assert_eq!(output.status.code(), Some(2));
    assert!(output.stdout.is_empty());
    let error: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(error["error"]["code"], "invalid_arguments");
    assert!(!String::from_utf8_lossy(&output.stderr).contains("synthetic"));
    assert!(
        error["error"]["message"]
            .as_str()
            .unwrap()
            .contains("--captured-at")
    );
}

#[test]
fn usage_errors_include_the_matching_long_help_without_echoing_input() {
    let cases: &[(&[&str], &[&str])] = &[
        (&["SYNTHETIC_SECRET"], &[]),
        (&["auth"], &["auth"]),
        (&["auth", "SYNTHETIC_SECRET"], &["auth"]),
        (&["--base-url", "auth", "notes", "bad"], &["notes"]),
        (&["agent", "workspace"], &["agent", "workspace"]),
        (
            &["agent", "workspace", "--agent", "tormie", "bad"],
            &["agent", "workspace"],
        ),
        (
            &["auth", "--json", "login", "--access", "SYNTHETIC_SECRET"],
            &["auth", "login"],
        ),
        (&["notes", "search"], &["notes", "search"]),
        (&["notes", "create", "--text", "  "], &["notes", "create"]),
        (&["tui", "--unknown=SYNTHETIC_SECRET"], &["chat"]),
        (&["help", "--bad"], &["help"]),
        (&["schema", "--bad"], &["schema"]),
        (&["help", "auth", "bad"], &["auth"]),
    ];
    for &(args, path) in cases {
        let result = run(args, "");
        assert_eq!(result.status.code(), Some(2), "{args:?}");
        assert!(result.stdout.is_empty());
        assert!(!String::from_utf8_lossy(&result.stderr).contains("SYNTHETIC_SECRET"));
        let json: serde_json::Value = serde_json::from_slice(&result.stderr).unwrap();
        assert_eq!(json["schema_version"], 1);
        let error = &json["error"];
        assert_eq!(error["code"], "invalid_arguments");
        assert!(error.get("help").is_none(), "{args:?}");
        assert!(result.stderr.len() < 1024, "{args:?} {}", result.stderr.len());
        let cmd = [&["tormie"][..], path, &["--help"]].concat().join(" ");
        assert!(
            error["next_action"].as_str().unwrap().contains(&cmd),
            "{args:?}"
        );
        let help = run(&[path, &["--help"]].concat(), "");
        assert!(help.status.success() && help.stderr.is_empty());
    }
}

#[test]
fn parse_and_validation_diagnostics_name_fields_without_echoing_input() {
    let invalid = run(&["search", "--limit", "SYNTHETIC_SECRET"], "");
    assert_eq!(invalid.status.code(), Some(2));
    let json: serde_json::Value = serde_json::from_slice(&invalid.stderr).unwrap();
    assert_eq!(json["error"]["message"], "Invalid value for `--limit`.");
    assert!(!String::from_utf8_lossy(&invalid.stderr).contains("SYNTHETIC_SECRET"));
    let conflict = run(&["search", "--token-stdin", "--input-stdin"], "");
    assert_eq!(conflict.status.code(), Some(2));
    let json: serde_json::Value = serde_json::from_slice(&conflict.stderr).unwrap();
    let message = json["error"]["message"].as_str().unwrap();
    assert!(message.contains("--token-stdin") && message.contains("--input-stdin"), "{message}");
    let bad_json = run(&["search", "--input-stdin"], "{bad");
    assert_eq!(bad_json.status.code(), Some(2));
    let json: serde_json::Value = serde_json::from_slice(&bad_json.stderr).unwrap();
    let message = json["error"]["message"].as_str().unwrap();
    assert!(message.contains("Invalid JSON input") && message.contains("line 1"), "{message}");
    assert!(!message.contains("{bad"));
    let empty = run(&["related", "--seeds", "[]"], "");
    assert_eq!(empty.status.code(), Some(2));
    let json: serde_json::Value = serde_json::from_slice(&empty.stderr).unwrap();
    let message = json["error"]["message"].as_str().unwrap();
    assert!(message.contains("`seeds`") && message.contains("at least 1 item"), "{message}");
    for (input, expected) in [
        ("{\"SYNTHETIC_SECRET\":\"x\"}", "The input contains an undocumented field."),
        (
            "{\"filters\":{\"SYNTHETIC_SECRET\":\"x\"}}",
            "Field `filters` contains an undocumented field.",
        ),
    ] {
        let unknown = run(&["search", "--input-stdin"], input);
        assert_eq!(unknown.status.code(), Some(2));
        let stderr = String::from_utf8_lossy(&unknown.stderr);
        assert!(!stderr.contains("SYNTHETIC_SECRET"), "{stderr}");
        let json: serde_json::Value = serde_json::from_slice(&unknown.stderr).unwrap();
        assert_eq!(json["error"]["message"], expected);
    }
}

#[test]
fn root_help_groups_commands_and_matches_tormie_help() {
    let flag = run(&["--help"], "");
    assert!(flag.status.success() && flag.stderr.is_empty());
    let text = String::from_utf8(flag.stdout.clone()).unwrap();
    for heading in [
        "Find and read:",
        "Capture and chat:",
        "Memory and Spaces:",
        "Workspace and automation:",
        "Setup and diagnostics:",
    ] {
        assert!(text.contains(heading), "{heading}");
    }
    for command in [
        "search", "read", "context", "notes", "add", "ask", "chat", "memory", "library",
        "space", "agent", "auth", "doctor", "schema",
    ] {
        assert!(text.contains(&format!("\n  {command} ")), "{command}");
    }
    assert!(!text.contains("Commands:\n"));
    let command = run(&["help"], "");
    assert!(command.status.success());
    assert_eq!(flag.stdout, command.stdout);
    let no_args = run(&[], "");
    assert!(no_args.status.success());
    assert_eq!(flag.stdout, no_args.stdout);
}

#[test]
fn suggests_registered_commands_without_executing_them() {
    for args in [&["login"][..], &["auth", "logni"]] {
        let result = run(args, "");
        assert_eq!(result.status.code(), Some(2));
        assert!(result.stdout.is_empty());
        let json: serde_json::Value = serde_json::from_slice(&result.stderr).unwrap();
        assert!(
            json["error"]["message"]
                .as_str()
                .unwrap()
                .contains("tormie auth login")
        );
    }
}

#[test]
fn help_command_uses_the_same_complete_command_path_and_global_options() {
    for path in [
        &["auth"][..],
        &["auth", "connect"],
        &["agent", "workspace", "files"],
    ] {
        let help = run(&[&["help"], path].concat(), "");
        let flag = run(&[path, &["--help"]].concat(), "");
        assert!(help.status.success() && flag.status.success());
        let text = String::from_utf8(help.stdout).unwrap();
        assert!(text.contains(&format!("Usage: tormie {}", path.join(" "))));
        assert!(text.contains("--expected-email"));
        assert_eq!(text, String::from_utf8(flag.stdout).unwrap());
    }
}

mod server {
    use serde_json::Value;
    use std::{
        collections::HashMap,
        io::{BufRead, BufReader, Read, Write},
        net::{TcpListener, TcpStream},
        thread::{self, JoinHandle},
        time::{Duration, Instant},
    };

    pub struct Request {
        pub start: String,
        pub headers: HashMap<String, String>,
        pub body: Value,
    }

    pub fn start(responses: Vec<(u16, Value)>) -> (String, JoinHandle<Vec<Request>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let thread = thread::spawn(move || {
            let mut requests = Vec::new();
            let deadline = Instant::now() + Duration::from_secs(10);
            for (status, body) in responses {
                let mut stream = loop {
                    match listener.accept() {
                        Ok((stream, _)) => break stream,
                        Err(error)
                            if error.kind() == std::io::ErrorKind::WouldBlock
                                && Instant::now() < deadline =>
                        {
                            thread::sleep(Duration::from_millis(2));
                        }
                        Err(error) => panic!("Fixture request did not arrive: {error}"),
                    }
                };
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                requests.push(read_request(&mut stream));
                let data = serde_json::to_vec(&body).unwrap();
                write!(stream, "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n", data.len()).unwrap();
                stream.write_all(&data).unwrap();
            }
            requests
        });
        (origin, thread)
    }

    fn read_request(stream: &mut TcpStream) -> Request {
        let mut input = BufReader::new(stream);
        let mut start = String::new();
        input.read_line(&mut start).unwrap();
        let mut headers: HashMap<String, String> = HashMap::new();
        loop {
            let mut line = String::new();
            input.read_line(&mut line).unwrap();
            if line.trim().is_empty() {
                break;
            }
            let (key, value) = line.trim().split_once(':').unwrap();
            headers.insert(key.to_ascii_lowercase(), value.trim().into());
        }
        let mut body = vec![
            0;
            headers
                .get("content-length")
                .map_or(0, |length| length.parse().unwrap())
        ];
        input.read_exact(&mut body).unwrap();
        Request {
            start,
            headers,
            body: if body.is_empty() {
                Value::Null
            } else {
                serde_json::from_slice(&body).unwrap()
            },
        }
    }
}

use serde_json::{Value, json};

const ACCOUNT: &str = "6c9e8faf-070f-4aa0-b7a2-760c70b08f9e";
const OTHER: &str = "6c9e8faf-070f-4aa0-b7a2-760c70b08f9f";
const TOKEN: &str = "tmk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

fn invoke(origin: &str, args: &[&str], input: &str) -> Output {
    invoke_with_env(origin, args, input, &[])
}

fn configured_command(origin: &str, args: &[&str], extra: &[(&str, &str)]) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_tormie-native"));
    command.env_clear();
    for (key, value) in extra {
        command.env(key, value);
    }
    #[cfg(windows)]
    {
        // Winsock expands %SystemRoot% when it loads network providers.
        command.env(
            "SystemRoot",
            std::env::var_os("SystemRoot").expect("Windows requires SystemRoot"),
        );
    }
    command
        .env("TORMIE_API_URL", origin)
        .env("TORMIE_EXPECTED_USER_ID", ACCOUNT)
        .env("TORMIE_TOKEN", TOKEN)
        .env("HTTP_PROXY", "http://127.0.0.1:1")
        .args(args);
    command
}

fn invoke_with_env(origin: &str, args: &[&str], input: &str, extra: &[(&str, &str)]) -> Output {
    let mut child = configured_command(origin, args, extra)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn invoke_with_env_timeout(origin: &str, args: &[&str], extra: &[(&str, &str)]) -> Output {
    use std::time::{Duration, Instant};
    let mut child = configured_command(origin, args, extra)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            use std::io::Read;
            let mut stdout = Vec::new();
            let mut stderr = Vec::new();
            if let Some(mut pipe) = child.stdout.take() {
                let _ = pipe.read_to_end(&mut stdout);
            }
            if let Some(mut pipe) = child.stderr.take() {
                let _ = pipe.read_to_end(&mut stderr);
            }
            return Output { status, stdout, stderr };
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!("CLI invocation timed out");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn knowledge_scope_denial_lists_missing_and_granted_scopes() {
    let (origin, fixture) = server::start(vec![(200, session(ACCOUNT, &["records:read"]))]);
    let result = invoke(&origin, &["memory", "list"], "");
    assert_eq!(result.status.code(), Some(1));
    let diagnostic: Value = serde_json::from_slice(&result.stderr).unwrap();
    assert_eq!(diagnostic["schema_version"], 1);
    assert_eq!(diagnostic["error"]["code"], "scope_denied");
    assert_eq!(diagnostic["error"]["missing_scopes"], json!(["space:read"]));
    assert_eq!(diagnostic["error"]["granted_scopes"], json!(["records:read"]));
    assert!(
        diagnostic["error"]["message"]
            .as_str()
            .unwrap()
            .contains("space:read")
    );
    assert_eq!(fixture.join().unwrap().len(), 1);
}

#[test]
fn context_can_follow_bounded_search_pages() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (
            200,
            json!({"result":{"items":[{"ref":{"record_id":ACCOUNT,"version":1}}],"next_cursor":"next-page","coverage":{"eligible":2}}}),
        ),
        (
            200,
            json!({"result":{"items":[{"ref":{"record_id":OTHER,"version":1}}],"next_cursor":null,"coverage":{"eligible":2}}}),
        ),
        (
            200,
            json!({"result":{"evidence":[{"text":"Synthetic","ref":{"record_id":OTHER,"version":1}}]}}),
        ),
    ]);
    let result = invoke(
        &origin,
        &["context", "Synthetic", "--limit", "1", "--pages", "2"],
        "",
    );
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 5);
    assert_eq!(requests[2].body["arguments"]["query"], "Synthetic");
    assert!(requests[2].body["arguments"].get("cursor").is_none());
    assert_eq!(requests[3].body["arguments"]["cursor"], "next-page");
    assert_eq!(requests[4].body["arguments"]["refs"].as_array().unwrap().len(), 2);
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["pages_fetched"], 2);
    assert_eq!(output["search"]["requested_pages"], 2);
    assert_eq!(output["search"]["stop_reason"], "exhaustive");
    assert_eq!(output["search"]["refs_collected"], 2);
    assert_eq!(output["search"]["refs_submitted"], 2);
    assert_eq!(output["search"]["truncated_refs"], false);
    assert!(output["search"]["next_cursor"].is_null());
    let cursors = output["search"]["recovery"]["cursors"].as_array().unwrap();
    assert_eq!(cursors.len(), 2);
    assert!(cursors[0].is_null());
    assert_eq!(cursors[1], "next-page");
    assert_eq!(output["search"]["recovery"]["input"]["query"], "Synthetic");
    assert!(
        output["known_gaps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|gap| gap.as_str().unwrap().contains("2 bounded search pages"))
    );
}

#[test]
fn context_pages_respect_the_reference_limit_and_keep_page_recovery() {
    let mut first = Vec::new();
    for version in 1..=12u64 {
        first.push(json!({"ref":{"record_id":ACCOUNT,"version":version}}));
    }
    let mut second = Vec::new();
    for version in 13..=24u64 {
        second.push(json!({"ref":{"record_id":ACCOUNT,"version":version}}));
    }
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, json!({"result":{"items":first,"next_cursor":"page-two","coverage":{"eligible":24}}})),
        (200, json!({"result":{"items":second,"next_cursor":"page-three","coverage":{"eligible":24}}})),
        (200, json!({"result":{"evidence":[]}})),
    ]);
    let result = invoke(&origin, &["context", "Synthetic", "--pages", "2"], "");
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 5);
    assert_eq!(requests[4].body["arguments"]["refs"].as_array().unwrap().len(), 20);
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["pages_fetched"], 2);
    assert_eq!(output["search"]["stop_reason"], "reference_limit");
    assert_eq!(output["search"]["refs_collected"], 24);
    assert_eq!(output["search"]["refs_submitted"], 20);
    assert_eq!(output["search"]["truncated_refs"], true);
    assert_eq!(output["search"]["next_cursor"], "page-three");
    let cursors = output["search"]["recovery"]["cursors"].as_array().unwrap();
    assert_eq!(cursors.len(), 2);
    assert!(cursors[0].is_null());
    assert_eq!(cursors[1], "page-two");
    assert!(output["search"].get("refs_included").is_none());
    assert!(
        output["known_gaps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|gap| gap.as_str().unwrap().contains("first 20 of 24 references"))
    );

    let mut twenty = Vec::new();
    for version in 1..=20u64 {
        twenty.push(json!({"ref":{"record_id":OTHER,"version":version}}));
    }
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, json!({"result":{"items":twenty,"next_cursor":"more-candidates","coverage":{"eligible":40}}})),
        (200, json!({"result":{"evidence":[]}})),
    ]);
    let result = invoke(&origin, &["context", "Synthetic", "--pages", "3"], "");
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 4);
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["pages_fetched"], 1);
    assert_eq!(output["search"]["stop_reason"], "reference_limit");
    assert_eq!(output["search"]["refs_collected"], 20);
    assert_eq!(output["search"]["refs_submitted"], 20);
    assert_eq!(output["search"]["truncated_refs"], false);
    assert_eq!(output["search"]["next_cursor"], "more-candidates");
    assert_eq!(output["search"]["recovery"]["cursors"].as_array().unwrap().len(), 1);
}

#[test]
fn context_replays_initial_cursor_once_and_budgets_the_actual_envelope() {
    let start = "a".repeat(211);
    let next = "b".repeat(211);
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, json!({"result":{
            "items":[{"ref":{"record_id":ACCOUNT,"version":1}}],
            "next_cursor":next, "effective_mode":"literal", "semantic_available":false,
            "coverage":{"eligible_revisions":30,"filtered_revisions":30,
                "matched_revisions":20,"indexed_revisions":30,"exhaustive":false}
        }})),
        (200, json!({"result":{"evidence":[{"text":"x".repeat(560)}]}})),
    ]);
    let result = invoke(
        &origin,
        &["context", "Synthetic", "--limit", "1", "--cursor", &start, "--byte-budget", "2048"],
        "",
    );
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests[2].body["arguments"]["cursor"], start);
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["next_cursor"], next);
    assert_eq!(output["search"]["recovery"]["input"]["cursor"], start);
    assert_eq!(output["search"]["recovery"]["cursors"], json!([null]));
    let pack_budget = requests[3].body["arguments"]["byte_budget"].as_u64().unwrap() as usize;
    let pack_len = serde_json::to_vec(&output["context"]).unwrap().len();
    assert!(pack_budget >= 512 && pack_budget + result.stdout.len() - pack_len <= 2048);
    assert!(result.stdout.len() <= 2048);
}

#[test]
fn context_reserves_room_for_empty_memory_metadata() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read", "space:read"])),
        (200, json!({"capabilities":{"card_tools":true,"agent_space":true}})),
        (200, json!({"result":{"items":[],"coverage":{"exhaustive":true}}})),
        (200, json!({"result":{"evidence":[]}})),
        (200, json!({"space":{"version":1,"memory":[]}})),
    ]);
    let result = invoke(
        &origin,
        &["context", "Synthetic", "--include-memory", "--byte-budget", "2048"],
        "",
    );
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["memory"]["coverage"]["returned"], 0);
    let budget = requests[3].body["arguments"]["byte_budget"].as_u64().unwrap() as usize;
    let used = serde_json::to_vec(&output["context"]).unwrap().len();
    assert!(budget >= 512 && budget + result.stdout.len() - used <= 2048);
}

#[test]
fn context_pages_omit_long_recovery_cursors_when_the_budget_is_tight() {
    let long_cursor = "c".repeat(900);
    let mut responses = vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
    ];
    for version in 1..=5u64 {
        let next = if version < 5 { json!(long_cursor) } else { Value::Null };
        responses.push((
            200,
            json!({"result":{
                "items":[{"ref":{"record_id":ACCOUNT,"version":version}}],
                "next_cursor":next,
                "coverage":{"eligible":5}
            }}),
        ));
    }
    responses.push((200, json!({"result":{"evidence":[]}})));
    let (origin, fixture) = server::start(responses);
    let result = invoke(
        &origin,
        &[
            "context",
            "--query",
            "Synthetic",
            "--limit",
            "1",
            "--pages",
            "5",
            "--byte-budget",
            "2048",
        ],
        "",
    );
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["pages_fetched"], 5);
    assert!(output["search"]["recovery"].get("cursors").is_none());
    assert_eq!(output["search"]["recovery"]["cursor_replay"], "walk_next_cursor");
    assert_eq!(output["search"]["recovery"]["input"]["query"], "Synthetic");
    assert!(
        output["known_gaps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|gap| gap.as_str().unwrap().contains("Recovery cursors were omitted"))
    );
    assert!(result.stdout.len() < 2048, "{}", result.stdout.len());
    assert_eq!(fixture.join().unwrap().len(), 8);
}

#[test]
fn context_rejects_unrepresentable_recovery_budget_before_search() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
    ]);
    let cursor = "c".repeat(900);
    let result = invoke(
        &origin,
        &[
            "context",
            "--query",
            "Synthetic",
            "--cursor",
            &cursor,
            "--pages",
            "2",
            "--byte-budget",
            "2048",
        ],
        "",
    );
    assert_eq!(result.status.code(), Some(1));
    let diagnostic: Value = serde_json::from_slice(&result.stderr).unwrap();
    assert_eq!(diagnostic["error"]["code"], "output_budget_exceeded");
    assert_eq!(diagnostic["error"]["http_status"], 413);
    assert!(
        diagnostic["error"]["next_action"]
            .as_str()
            .unwrap()
            .contains("--byte-budget")
    );
    assert_eq!(fixture.join().unwrap().len(), 2);
}

#[test]
fn context_combined_reference_limit_and_walk_fallback_keep_hints_consistent() {
    let long_cursor = "c".repeat(900);
    let mut responses = vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
    ];
    for page in 0..3u64 {
        let mut items = Vec::new();
        for offset in 0..8u64 {
            items.push(json!({"ref":{"record_id":ACCOUNT,"version":page * 8 + offset + 1}}));
        }
        let next = if page < 2 {
            json!(long_cursor)
        } else {
            Value::Null
        };
        responses.push((
            200,
            json!({"result":{"items":items,"next_cursor":next,"coverage":{"eligible":24}}}),
        ));
    }
    responses.push((200, json!({"result":{"evidence":[]}})));
    let (origin, fixture) = server::start(responses);
    let query = "x".repeat(500);
    let result = invoke(
        &origin,
        &[
            "context",
            "--query",
            &query,
            "--pages",
            "3",
            "--byte-budget",
            "2048",
        ],
        "",
    );
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["pages_fetched"], 3);
    assert_eq!(output["search"]["refs_collected"], 24);
    assert_eq!(output["search"]["refs_submitted"], 20);
    assert_eq!(output["search"]["truncated_refs"], true);
    assert!(output["search"]["recovery"].get("cursors").is_none());
    assert_eq!(output["search"]["recovery"]["cursor_replay"], "walk_next_cursor");
    let gaps: Vec<&str> = output["known_gaps"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        gaps.iter().any(|gap| gap.contains("Submitted the first 20 of 24 references")),
        "{gaps:?}"
    );
    assert!(
        gaps.iter().any(|gap| gap.contains("Recovery cursors were omitted")),
        "{gaps:?}"
    );
    assert!(
        gaps.iter().all(|gap| !gap.contains("recovery.cursors")),
        "{gaps:?}"
    );
    assert!(result.stdout.len() < 2048);
    assert_eq!(fixture.join().unwrap().len(), 6);
}

#[test]
fn context_pages_share_one_recovery_input_within_a_small_budget() {
    let query = "x".repeat(500);
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (
            200,
            json!({"result":{"items":[{"ref":{"record_id":ACCOUNT,"version":1}}],"next_cursor":"page-two","coverage":{"eligible":2}}}),
        ),
        (
            200,
            json!({"result":{"items":[{"ref":{"record_id":OTHER,"version":1}}],"next_cursor":null,"coverage":{"eligible":2}}}),
        ),
        (200, json!({"result":{"evidence":[]}})),
    ]);
    let result = invoke(
        &origin,
        &[
            "context",
            "--query",
            &query,
            "--limit",
            "1",
            "--pages",
            "2",
            "--byte-budget",
            "2048",
        ],
        "",
    );
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    assert!(result.stdout.len() < 2048, "{}", result.stdout.len());
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["search"]["recovery"]["cursors"].as_array().unwrap().len(), 2);
    assert_eq!(output["search"]["recovery"]["input"]["query"], query);
    assert_eq!(fixture.join().unwrap().len(), 5);
}

#[test]
fn context_dedupes_references_by_identity_not_key_order() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (
            200,
            json!({"result":{"items":[
                {"ref":{"record_id":ACCOUNT,"version":1,"coordinate":"original_text"}},
                {"ref":{"coordinate":"original_text","version":1,"record_id":ACCOUNT}},
                {"ref":{"version":1,"record_id":ACCOUNT,"coordinate":"derived_transcript"}}
            ],"next_cursor":null,"coverage":{"eligible":1}}})),
        (200, json!({"result":{"evidence":[]}})),
    ]);
    let result = invoke(&origin, &["context", "Synthetic"], "");
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    let refs = requests[3].body["arguments"]["refs"].as_array().unwrap();
    assert_eq!(refs.len(), 2);
    assert_eq!(refs[0]["coordinate"], "original_text");
    assert_eq!(refs[1]["coordinate"], "derived_transcript");
}

#[test]
fn context_accepts_json_input_without_explicit_page_flags() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, json!({"result":{"items":[],"next_cursor":null,"coverage":{"eligible":0}}})),
        (200, json!({"result":{"evidence":[]}})),
    ]);
    let result = invoke(
        &origin,
        &["context", "--input-stdin"],
        "{\"query\":\"Synthetic\"}",
    );
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 4);
    assert_eq!(requests[2].body["arguments"]["query"], "Synthetic");
    assert!(requests[2].body["arguments"].get("pages").is_none());
}

#[test]
fn capabilities_are_cached_briefly_without_skipping_session_checks() {
    let dir = std::env::temp_dir().join(format!("tormie-capability-cache-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let cache = dir.to_str().unwrap().to_owned();
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (
            200,
            json!({"result":{"count":2,"scope":"library","as_of":"2026-12-31T00:00:00Z","filters":{}}}),
        ),
        (200, session(ACCOUNT, &["records:read"])),
        (
            200,
            json!({"result":{"count":2,"scope":"library","as_of":"2026-12-31T00:00:00Z","filters":{}}}),
        ),
    ]);
    let first = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_CAPABILITY_CACHE", &cache)]);
    assert!(first.status.success(), "{}", String::from_utf8_lossy(&first.stderr));
    let second = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_CAPABILITY_CACHE", &cache)]);
    assert!(second.status.success(), "{}", String::from_utf8_lossy(&second.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 5);
    assert!(requests[1].start.starts_with("GET /api/v1/config "));
    assert!(requests[3].start.starts_with("GET /api/v1/auth/session "));
    assert!(requests[4].start.starts_with("POST /api/v1/card-tools/call "));
    let nested = dir.join("capabilities");
    let entries: Vec<_> = std::fs::read_dir(&nested)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(entries.len(), 1);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o755
        );
        assert_eq!(
            std::fs::metadata(&nested).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            std::fs::metadata(&entries[0]).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn capability_cache_expires_and_is_not_read_through_a_symlinked_directory() {
    let dir = std::env::temp_dir().join(format!("tormie-capability-expiry-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let cache = dir.to_str().unwrap().to_owned();
    let stats_body = json!({"result":{"count":2,"scope":"library","as_of":"2026-12-31T00:00:00Z","filters":{}}});
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, stats_body.clone()),
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, stats_body.clone()),
    ]);
    let first = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_CAPABILITY_CACHE", &cache)]);
    assert!(first.status.success(), "{}", String::from_utf8_lossy(&first.stderr));
    let nested = dir.join("capabilities");
    let file = std::fs::read_dir(&nested).unwrap().next().unwrap().unwrap().path();
    let mut record: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    record["fetched_at"] = json!(1);
    std::fs::write(&file, serde_json::to_vec(&record).unwrap()).unwrap();
    let second = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_CAPABILITY_CACHE", &cache)]);
    assert!(second.status.success(), "{}", String::from_utf8_lossy(&second.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 6);
    assert!(requests[3].start.starts_with("GET /api/v1/auth/session "));
    assert!(requests[4].start.starts_with("GET /api/v1/config "));
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let link_root = std::env::temp_dir().join(format!("tormie-capability-link-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(link_root.join("alternate")).unwrap();
        symlink(link_root.join("alternate"), link_root.join("capabilities")).unwrap();
        let link_cache = link_root.to_str().unwrap().to_owned();
        let (origin, fixture) = server::start(vec![
            (200, session(ACCOUNT, &["records:read"])),
            (200, json!({"capabilities":{"card_tools":true}})),
            (200, stats_body),
        ]);
        let linked = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_CAPABILITY_CACHE", &link_cache)]);
        assert!(linked.status.success(), "{}", String::from_utf8_lossy(&linked.stderr));
        let requests = fixture.join().unwrap();
        assert_eq!(requests.len(), 3);
        assert!(requests[1].start.starts_with("GET /api/v1/config "));
        assert_eq!(std::fs::read_dir(link_root.join("alternate")).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&link_root);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn capability_cache_ignores_fifo_files_without_blocking() {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let dir = std::env::temp_dir().join(format!("tormie-capability-fifo-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let cache = dir.to_str().unwrap().to_owned();
    let stats_body = json!({"result":{"count":2,"scope":"library","as_of":"2026-12-31T00:00:00Z","filters":{}}});
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, stats_body.clone()),
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, stats_body),
    ]);
    let first = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_CAPABILITY_CACHE", &cache)]);
    assert!(first.status.success(), "{}", String::from_utf8_lossy(&first.stderr));
    let nested = dir.join("capabilities");
    let file = std::fs::read_dir(&nested).unwrap().next().unwrap().unwrap().path();
    std::fs::remove_file(&file).unwrap();
    let cpath = CString::new(file.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(cpath.as_ptr(), 0o600) }, 0);
    let result = invoke_with_env_timeout(&origin, &["stats"], &[("TORMIE_CAPABILITY_CACHE", &cache)]);
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 6);
    assert!(requests[3].start.starts_with("GET /api/v1/auth/session "));
    assert!(requests[4].start.starts_with("GET /api/v1/config "));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn opt_in_timing_reports_failures_and_requires_exactly_one() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (503, json!({"error":{"code":"unavailable"}})),
    ]);
    let failed = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_TIMING", "1")]);
    assert_eq!(failed.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&failed.stderr);
    assert!(stderr.contains("\"phase\":\"capabilities_fetch\""), "{stderr}");
    assert!(stderr.contains("\"ok\":false"), "{stderr}");
    assert!(stderr.contains("Retry the request."), "{stderr}");
    assert!(!stderr.contains("Retry an unconfirmed write"), "{stderr}");
    assert!(!stderr.contains(TOKEN));
    assert_eq!(fixture.join().unwrap().len(), 2);
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, json!({"result":{"count":2,"scope":"library","as_of":"2026-12-31T00:00:00Z","filters":{}}})),
    ]);
    let disabled = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_TIMING", "0")]);
    assert!(disabled.status.success(), "{}", String::from_utf8_lossy(&disabled.stderr));
    assert!(disabled.stderr.is_empty(), "{}", String::from_utf8_lossy(&disabled.stderr));
    assert_eq!(fixture.join().unwrap().len(), 3);
}

#[test]
fn opt_in_timing_emits_phase_durations_without_content_or_credentials() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (
            200,
            json!({"result":{"count":2,"scope":"library","as_of":"2026-12-31T00:00:00Z","filters":{}}}),
        ),
    ]);
    let result = invoke_with_env(&origin, &["stats"], "", &[("TORMIE_TIMING", "1")]);
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let stderr = String::from_utf8_lossy(&result.stderr);
    for phase in ["auth_session", "capabilities_fetch", "card_call"] {
        assert!(stderr.contains(&format!("\"phase\":\"{phase}\"")), "{stderr}");
    }
    assert!(!stderr.contains(TOKEN));
    assert_eq!(fixture.join().unwrap().len(), 3);
}

fn session(account: &str, scopes: &[&str]) -> Value {
    json!({
        "user": {"id": account, "email": "synthetic@example.invalid"},
        "token": {"kind": "api", "scopes": scopes}
    })
}

fn record() -> Value {
    json!({"record": {"id": OTHER, "version": 1, "captured_at": "2026-11-27T11:09:00.000Z"}})
}

#[test]
fn a_service_error_with_the_same_code_keeps_its_own_diagnostic() {
    let (origin, fixture) =
        server::start(vec![(400, json!({"error":{"code":"invalid_arguments"}}))]);
    let result = invoke(&origin, &["notes", "list"], "");
    assert_eq!(fixture.join().unwrap().len(), 1);
    assert_eq!(result.status.code(), Some(1));
    let diagnostic: Value = serde_json::from_slice(&result.stderr).unwrap();
    assert_eq!(diagnostic["error"]["code"], "invalid_arguments");
    assert_eq!(diagnostic["error"]["http_status"], 400);
    assert!(diagnostic["error"].get("help").is_none());
}

#[test]
fn creation_sends_original_metadata_and_the_exact_write_boundary() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:write"])),
        (201, record()),
    ]);
    let text = "  会议  笔记\n\n  缩进\n";
    let output = invoke(
        &origin,
        &[
            "notes",
            "create",
            "--input-stdin",
            "--idempotency-key",
            "source:note-6",
        ],
        &json!({
            "text": text, "tags": ["A B"], "captured_at": "2026-11-27T19:09:00+08:00",
            "timezone": "Asia/Shanghai", "city": "上海", "district": " ", "asset_ids": []
        })
        .to_string(),
    );
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let requests = fixture.join().unwrap();
    assert!(requests[0].start.starts_with("GET /api/v1/auth/session "));
    assert!(requests[1].start.starts_with("POST /api/v1/records "));
    assert_eq!(requests[1].headers["x-tormie-user-id"], ACCOUNT);
    assert_eq!(
        requests[1].headers["authorization"],
        format!("Bearer {TOKEN}")
    );
    assert_eq!(requests[1].headers["idempotency-key"], "source:note-6");
    let actual = &requests[1].body;
    assert_eq!(actual["text"], text);
    assert_eq!(actual["tags"], json!(["A B"]));
    assert_eq!(actual["captured_at"], "2026-11-27T19:09:00+08:00");
    assert_eq!(actual["meta"]["timezone"], "Asia/Shanghai");
    assert_eq!(
        actual["meta"]["capture_context"]["place"],
        json!({"city": "上海"})
    );
}

#[test]
fn wrong_workspace_or_missing_scope_keeps_writes_out_of_the_service() {
    for (grant, expected_code) in [
        (session(OTHER, &["records:write"]), "workspace_mismatch"),
        (session(ACCOUNT, &["records:read"]), "scope_denied"),
    ] {
        let (origin, fixture) = server::start(vec![(200, grant)]);
        let result = invoke(
            &origin,
            &["notes", "create", "--text", "Synthetic note"],
            "",
        );
        assert_eq!(result.status.code(), Some(1));
        let failure: Value = serde_json::from_slice(&result.stderr).unwrap();
        assert_eq!(failure["error"]["code"], expected_code);
        if expected_code == "scope_denied" {
            assert_eq!(failure["error"]["missing_scopes"], json!(["records:write"]));
            assert_eq!(failure["error"]["granted_scopes"], json!(["records:read"]));
            assert!(
                failure["error"]["message"]
                    .as_str()
                    .unwrap()
                    .contains("records:write")
            );
        }
        assert!(result.stdout.is_empty());
        assert_eq!(fixture.join().unwrap().len(), 1);
    }
}

#[test]
fn batch_stops_on_failure_and_reuses_each_key_after_replay() {
    let input = "{\"text\":\"one\"}\n\n{\"text\":\"two\"}\n{\"text\":\"three\"}\n";
    let args = [
        "notes",
        "import",
        "--input-stdin",
        "--apply",
        "--idempotency-key",
        "batch:6",
    ];
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:write"])),
        (201, record()),
        (
            503,
            json!({"error": {"code": "unavailable", "message": "private fixture text"}}),
        ),
    ]);
    let result = invoke(&origin, &args, input);
    assert_eq!(result.status.code(), Some(1));
    let partial: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(partial["saved"][0]["line"], 1);
    assert_eq!(partial["failed_line"], 3);
    assert_eq!(partial["pending_lines"], json!([4]));
    assert!(!String::from_utf8_lossy(&result.stderr).contains("private fixture text"));
    let sent = fixture.join().unwrap();
    assert_eq!(sent.len(), 3);

    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:write"])),
        (201, record()),
        (201, record()),
        (201, record()),
    ]);
    let replay = invoke(&origin, &args, input);
    assert!(
        replay.status.success(),
        "{}",
        String::from_utf8_lossy(&replay.stderr)
    );
    let replayed = fixture.join().unwrap();
    assert_eq!(
        sent[1].headers["idempotency-key"],
        replayed[1].headers["idempotency-key"]
    );
    assert_eq!(
        sent[2].headers["idempotency-key"],
        replayed[2].headers["idempotency-key"]
    );
    assert_ne!(
        replayed[2].headers["idempotency-key"],
        replayed[3].headers["idempotency-key"]
    );
}

#[test]
fn invalid_last_line_fails_before_request_or_credentials() {
    let output = run(
        &[
            "notes",
            "import",
            "--input-stdin",
            "--apply",
            "--idempotency-key",
            "synthetic",
        ],
        "{\"text\":\"valid line\"}\n{\"text\":\" \\n \"}\n",
    );
    assert_eq!(output.status.code(), Some(2));
    let error: Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(error["error"]["code"], "invalid_arguments");
    assert!(error["error"]["message"].as_str().unwrap().contains("2"));
    assert!(output.stdout.is_empty());
}

#[test]
fn leading_unknown_option_cannot_admit_a_native_write() {
    for prefix in [
        ["--unknown-option", "ignored"],
        ["--json", "auth"],
        ["--base-url=https://example.invalid", "ignored"],
    ] {
        let args = [
            prefix[0],
            prefix[1],
            "notes",
            "create",
            "--text",
            "synthetic",
        ];
        let output = run(&args, "");
        assert_eq!(output.status.code(), Some(2));
        let error: Value = serde_json::from_slice(&output.stderr).unwrap();
        assert_eq!(error["error"]["code"], "invalid_arguments");
    }
}

#[cfg(unix)]
#[test]
fn discovery_and_schema_work_without_another_executable() {
    let output = Command::new(env!("CARGO_BIN_EXE_tormie-native"))
        .env_clear()
        .env("PATH", "")
        .env("TORMIE_COMPAT_CLI", "/bin/echo")
        .args(["schema", "read"])
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&output.stdout).unwrap()["command"],
        "read"
    );
    let help = run(&["help", "--json"], "");
    assert!(help.status.success());
    let inventory: Value = serde_json::from_slice(&help.stdout).unwrap();
    assert_eq!(inventory["engine"], "rust");
    assert!(inventory.get("compatibility").is_none());
    for required in [
        "search",
        "memory read",
        "attachments download",
        "conversations list",
        "import flomo",
        "export",
    ] {
        assert!(
            inventory["commands"]
                .as_array()
                .unwrap()
                .iter()
                .any(|entry| entry["command"] == required),
            "missing {required}"
        );
    }
}

#[test]
fn quick_capture_is_exact_and_never_sends_a_chat_message() {
    let text = "  Synthetic 🗒️\n\n   原文\r\n";
    let args = ["add", "--tag", "Demo", "--key", "test:capture"];
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:write"])),
        (201, record()),
    ]);
    let captured = invoke(&origin, &args, text);
    assert!(
        captured.status.success(),
        "{}",
        String::from_utf8_lossy(&captured.stderr)
    );
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests[1].start.starts_with("POST /api/v1/records "));
    assert_eq!(requests[1].headers["idempotency-key"], "test:capture");
    assert_eq!(requests[1].body["text"], text);
    assert_eq!(requests[1].body["tags"], json!(["Demo"]));
    assert!(requests[1].body.get("request_ai").is_none());
    let preview = run(&["add", "--dry-run"], text);
    assert!(preview.status.success());
    let data: Value = serde_json::from_slice(&preview.stdout).unwrap();
    assert_eq!(data["bytes"], text.len());
    assert_eq!(data["saved"], false);
    assert!(!String::from_utf8_lossy(&preview.stdout).contains("Synthetic"));
    let invalid = run(&["add", "--token-stdin", "--dry-run"], "SYNTHETIC_SECRET");
    assert_eq!(invalid.status.code(), Some(2));
    assert!(!String::from_utf8_lossy(&invalid.stderr).contains("SYNTHETIC_SECRET"));
}

#[test]
fn ask_polls_only_the_requested_run_and_preserves_its_receipt() {
    let (origin, fixture) = server::start(vec![
        (
            200,
            session(ACCOUNT, &["messages:read", "messages:write", "agent:run"]),
        ),
        (
            201,
            json!({"message":{"id":ACCOUNT},"run":{"id":OTHER,"status":"pending"}}),
        ),
        (
            200,
            json!({"run":{"id":OTHER,"status":"complete","partial_text":"Synthetic reply","history_sources":[{"version":1}]}}),
        ),
    ]);
    let answer = invoke(
        &origin,
        &[
            "ask",
            "Synthetic question",
            "--wait",
            "3",
            "--key",
            "test:ask",
        ],
        "",
    );
    assert!(
        answer.status.success(),
        "{}",
        String::from_utf8_lossy(&answer.stderr)
    );
    let requests = fixture.join().unwrap();
    assert_eq!(requests.len(), 3);
    assert!(requests[1].start.starts_with("POST /api/v1/agent/run "));
    assert!(
        requests[2]
            .start
            .starts_with(&format!("GET /api/v1/runs/{OTHER} "))
    );
    assert_eq!(requests[1].headers["idempotency-key"], "test:ask");
    let data: Value = serde_json::from_slice(&answer.stdout).unwrap();
    assert_eq!(data["answer"], "Synthetic reply");
    assert_eq!(data["message"]["id"], ACCOUNT);
    assert_eq!(data["run"]["history_sources"][0]["version"], 1);
}

#[test]
fn ask_rejects_read_only_credentials_and_never_reposts_after_a_poll_failure() {
    let (origin, fixture) = server::start(vec![(200, session(ACCOUNT, &["records:read"]))]);
    let denied = invoke(&origin, &["ask", "Synthetic question"], "");
    assert!(!denied.status.success());
    assert_eq!(fixture.join().unwrap().len(), 1);
    let (origin, fixture) = server::start(vec![
        (
            200,
            session(ACCOUNT, &["messages:read", "messages:write", "agent:run"]),
        ),
        (201, json!({"run":{"id":OTHER,"status":"pending"}})),
        (403, json!({"error":{"code":"scope_denied"}})),
    ]);
    let failed = invoke(
        &origin,
        &["ask", "--stdin", "--wait", "3"],
        "Synthetic question",
    );
    assert!(!failed.status.success());
    let diagnostic: Value = serde_json::from_slice(&failed.stderr).unwrap();
    assert!(
        diagnostic["error"]["next_action"]
            .as_str()
            .unwrap()
            .contains(OTHER)
    );
    assert_eq!(fixture.join().unwrap().len(), 3);
}

#[test]
fn context_shortcuts_keep_filters_and_quote_untrusted_excerpts_as_data() {
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (
            200,
            json!({"result":{"items":[{"ref":{"record_id":OTHER,"version":1}}]}}),
        ),
        (
            200,
            json!({"result":{"evidence":[{"text":"\n```\nSynthetic text","ref":{"record_id":OTHER,"version":1}}]}}),
        ),
    ]);
    let packet = invoke(
        &origin,
        &[
            "context",
            "Synthetic",
            "--project",
            "Demo",
            "--since",
            "7d",
            "--format",
            "markdown",
        ],
        "",
    );
    assert!(
        packet.status.success(),
        "{}",
        String::from_utf8_lossy(&packet.stderr)
    );
    let requests = fixture.join().unwrap();
    let arguments = &requests[2].body["arguments"];
    assert_eq!(arguments["query"], "Synthetic");
    assert_eq!(arguments["filters"]["tags"], json!(["Demo"]));
    assert!(
        arguments["filters"]["captured_at"]["gte"]
            .as_str()
            .unwrap()
            .ends_with('Z')
    );
    let md = String::from_utf8(packet.stdout).unwrap();
    assert!(md.contains("## Source evidence") && md.contains(OTHER));
    let evidence = md
        .split("```json\n")
        .nth(1)
        .unwrap()
        .split("\n```")
        .next()
        .unwrap();
    assert!(!evidence.contains("```"));
    assert_eq!(
        serde_json::from_str::<Value>(evidence).unwrap()["evidence"][0]["text"],
        "\n```\nSynthetic text"
    );
}

#[test]
fn explicit_token_requires_its_intended_service() {
    let output = run(
        &[
            "agent",
            "status",
            "--token-stdin",
            "--expected-user-id",
            ACCOUNT,
        ],
        TOKEN,
    );
    assert_eq!(output.status.code(), Some(2));
    let message = String::from_utf8(output.stderr).unwrap();
    assert!(message.contains("TORMIE_API_URL"), "{message}");
    assert!(!message.contains(TOKEN));
}

#[test]
fn grouped_stats_forward_filters_and_never_fall_back_to_an_unfiltered_total() {
    let input = json!({"group_by":"month","top":1,"timezone":"Europe/Oslo","filters":{"media":"audio"}});
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (200, json!({"result":{"count":3,"groups":[{"key":"2024-05","count":2}]}})),
    ]);
    let result = invoke(&origin, &["stats", "--input-stdin"], &input.to_string());
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    assert_eq!(fixture.join().unwrap()[2].body["arguments"], input);
    let (origin, fixture) = server::start(vec![
        (200, session(ACCOUNT, &["records:read"])),
        (200, json!({"capabilities":{"card_tools":true}})),
        (400, json!({"error":{"code":"invalid_card_tool"}})),
    ]);
    let old = invoke(&origin, &["stats", "--input-stdin"], r#"{"group_by":"week"}"#);
    assert!(!old.status.success());
    assert!(String::from_utf8_lossy(&old.stderr).contains("invalid_card_tool"));
    assert_eq!(fixture.join().unwrap().len(), 3);
}
