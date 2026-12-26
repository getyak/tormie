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
        let error = &json["error"];
        assert_eq!(error["code"], "invalid_arguments");
        let cmd = [&["tormie"][..], path, &["--help"]].concat().join(" ");
        assert!(
            error["next_action"].as_str().unwrap().contains(&cmd),
            "{args:?}"
        );
        let help = run(&[path, &["--help"]].concat(), "");
        assert!(help.status.success() && help.stderr.is_empty());
        assert_eq!(
            error["help"],
            String::from_utf8(help.stdout).unwrap(),
            "{args:?}"
        );
    }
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
    let mut command = Command::new(env!("CARGO_BIN_EXE_tormie-native"));
    command.env_clear();
    #[cfg(windows)]
    {
        // Winsock expands %SystemRoot% when it loads network providers.
        command.env(
            "SystemRoot",
            std::env::var_os("SystemRoot").expect("Windows requires SystemRoot"),
        );
    }
    let mut child = command
        .env("TORMIE_API_URL", origin)
        .env("TORMIE_EXPECTED_USER_ID", ACCOUNT)
        .env("TORMIE_TOKEN", TOKEN)
        .env("HTTP_PROXY", "http://127.0.0.1:1")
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
