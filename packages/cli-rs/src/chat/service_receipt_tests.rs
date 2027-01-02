use super::*;
use crate::api::{Api, Connection};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const ACCOUNT: &str = "6c9e8faf-070f-4aa0-b7a2-760c70b08f9e";
const TOKEN: &str = "tms_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

mod server {
    use super::*;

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
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut start = String::new();
                reader.read_line(&mut start).unwrap();
                let mut headers: HashMap<String, String> = HashMap::new();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    let (key, value) = line.trim().split_once(':').unwrap();
                    headers.insert(key.to_ascii_lowercase(), value.trim().into());
                }
                let length = headers
                    .get("content-length")
                    .map_or(0, |length| length.parse::<usize>().unwrap());
                let mut raw = vec![0; length];
                reader.read_exact(&mut raw).unwrap();
                requests.push(Request {
                    start: start.trim().into(),
                    headers,
                    body: if raw.is_empty() {
                        Value::Null
                    } else {
                        serde_json::from_slice(&raw).unwrap()
                    },
                });
                let data = serde_json::to_vec(&body).unwrap();
                write!(
                    stream,
                    "HTTP/1.1 {status} Synthetic\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n",
                    data.len()
                )
                .unwrap();
                stream.write_all(&data).unwrap();
            }
            requests
        });
        (origin, thread)
    }
}

fn session() -> Value {
    json!({"user": {"id": ACCOUNT, "email": "synthetic@example.test"}})
}

fn stored_message(id: Uuid, conversation: Uuid, text: &str) -> Value {
    json!({
        "id": id,
        "user_id": ACCOUNT,
        "conversation_id": conversation,
        "role": "user",
        "text": text,
        "status": "complete",
        "created_at": "2027-01-01T00:00:00.000Z",
    })
}

fn run_json(id: Uuid, status: &str) -> Value {
    json!({
        "id": id,
        "status": status,
        "message_id": null,
        "agent_name": null,
        "partial_text": "",
        "question": null,
        "todos": [],
        "metrics": {},
        "error": null,
    })
}

fn page(conversation: Uuid, messages: Vec<Value>, runs: Vec<Value>) -> Value {
    json!({
        "conversation": {"id": conversation, "title": null},
        "messages": messages,
        "next_cursor": null,
        "runs": runs,
    })
}

fn api_for(origin: &str) -> Api {
    Connection {
        origin: Some(origin.to_owned()),
        expected_user: Some(ACCOUNT.to_owned()),
        expected_email: Some("synthetic@example.test".into()),
        token_stdin: false,
    }
    .connect_token(false, Some(TOKEN.to_owned()))
    .unwrap()
}

fn chat_for(api: Api, conversation: Option<Uuid>) -> ChatService {
    ChatService {
        api,
        state: Snapshot {
            account: Some("synthetic@example.test".into()),
            conversation: conversation.map(|id| Conversation { id, title: None }),
            ..Snapshot::default()
        },
        next_cursor: None,
        latest_paged_message: None,
        new_key: Uuid::new_v4(),
        poll_paused: false,
        poll_failures: 0,
        tool_mode: None,
        message_only: false,
    }
}

#[test]
fn receipt_inspection_requires_exact_owner_text_status_and_conversation() {
    let key = Uuid::new_v4();
    let conversation = Uuid::new_v4();
    let owner = ACCOUNT.to_owned();
    let message = stored_message(key, conversation, "Synthetic saved message");
    let value = json!({"message": message});

    match receipt_from_inspection(
        &value,
        key,
        "Synthetic saved message",
        Some(&owner),
        Some(conversation),
    ) {
        Receipt::Saved {
            message,
            conversation: returned,
        } => {
            assert_eq!(message.id, key);
            assert_eq!(returned, Some(conversation));
        }
        _ => panic!("matching receipt must be accepted"),
    }
    assert!(matches!(
        receipt_from_inspection(
            &value,
            key,
            "Synthetic saved message",
            Some(&owner),
            None
        ),
        Receipt::Saved { .. }
    ));

    let mut wrong = message.clone();
    wrong["text"] = json!("Different wording");
    assert!(matches!(
        receipt_from_inspection(&json!({"message": wrong}), key, "Synthetic saved message", Some(&owner), None),
        Receipt::Mismatch
    ));
    let mut wrong = message.clone();
    wrong["role"] = json!("assistant");
    assert!(matches!(
        receipt_from_inspection(&json!({"message": wrong}), key, "Synthetic saved message", Some(&owner), None),
        Receipt::Mismatch
    ));
    let mut wrong = message.clone();
    wrong["status"] = json!("pending");
    assert!(matches!(
        receipt_from_inspection(&json!({"message": wrong}), key, "Synthetic saved message", Some(&owner), None),
        Receipt::Mismatch
    ));
    let mut wrong = message.clone();
    wrong["user_id"] = json!(Uuid::new_v4().to_string());
    assert!(matches!(
        receipt_from_inspection(&json!({"message": wrong}), key, "Synthetic saved message", Some(&owner), None),
        Receipt::Mismatch
    ));
    assert!(matches!(
        receipt_from_inspection(&value, key, "Synthetic saved message", Some(&owner), Some(Uuid::new_v4())),
        Receipt::Mismatch
    ));
    assert!(matches!(
        receipt_from_inspection(&json!({}), key, "Synthetic saved message", Some(&owner), None),
        Receipt::Mismatch
    ));
}

#[test]
fn unknown_send_checks_the_saved_receipt_once_without_replaying_the_post() {
    let key = Uuid::new_v4();
    let conversation = Uuid::new_v4();
    let text = "Synthetic receipt message";
    let saved = stored_message(key, conversation, text);
    let (origin, server) = server::start(vec![
        (200, session()),
        (
            503,
            json!({"error": {"code": "temporarily_unavailable", "message": "Try again."}}),
        ),
        (200, json!({"message": saved.clone()})),
        (
            200,
            page(
                conversation,
                vec![saved],
                vec![run_json(Uuid::new_v4(), "pending")],
            ),
        ),
    ]);
    let api = api_for(&origin);
    let mut chat = chat_for(api, Some(conversation));
    let (updates, received) = crossbeam_channel::unbounded();
    handle_send_request(&mut chat, &updates, text.to_owned(), key).unwrap();
    let updates: Vec<Update> = received.try_iter().collect();
    assert_eq!(updates.len(), 1);
    let Update::Sent(snapshot) = &updates[0] else {
        panic!("expected reconciled send update");
    };
    assert_eq!(
        snapshot
            .messages
            .iter()
            .filter(|message| message.id == key)
            .count(),
        1
    );
    let requests = server.join().unwrap();
    assert_eq!(requests.len(), 4);
    assert!(requests[1].start.starts_with("POST /api/v1/agent/run"));
    assert_eq!(requests[1].body["id"], json!(key));
    assert_eq!(
        requests[1].headers.get("idempotency-key"),
        Some(&key.to_string())
    );
    assert!(requests[2]
        .start
        .starts_with(&format!("GET /api/v1/messages/{key}/inspection")));
    assert!(requests[3].start.starts_with("GET /api/v1/messages?"));
    assert_eq!(
        requests
            .iter()
            .filter(|request| request.start.starts_with("POST "))
            .count(),
        1,
        "an unknown send must not be replayed as another request"
    );
}

#[test]
fn missing_receipt_allows_only_an_explicit_same_key_retry_after_inspection() {
    let key = Uuid::new_v4();
    let conversation = Uuid::new_v4();
    let text = "Synthetic unsaved message";
    let saved = stored_message(key, conversation, text);
    let (origin, server) = server::start(vec![
        (200, session()),
        (
            503,
            json!({"error": {"code": "temporarily_unavailable", "message": "Try again."}}),
        ),
        (
            404,
            json!({"error": {"code": "not_found", "message": "Message not found."}}),
        ),
        (
            404,
            json!({"error": {"code": "not_found", "message": "Message not found."}}),
        ),
        (
            201,
            json!({"message": saved, "run": run_json(Uuid::new_v4(), "pending")}),
        ),
    ]);
    let api = api_for(&origin);
    let mut chat = chat_for(api, Some(conversation));
    let (updates, received) = crossbeam_channel::unbounded();
    handle_send_request(&mut chat, &updates, text.to_owned(), key).unwrap();
    let first: Vec<Update> = received.try_iter().collect();
    assert_eq!(first.len(), 2);
    assert!(matches!(first[0], Update::State(_)));
    assert!(matches!(first[1], Update::SendNotSaved(_)));

    handle_retry_request(&mut chat, &updates, text.to_owned(), key).unwrap();
    let retried: Vec<Update> = received.try_iter().collect();
    assert_eq!(retried.len(), 1);
    assert!(matches!(retried[0], Update::Sent(_)));
    let requests = server.join().unwrap();
    assert_eq!(requests.len(), 5);
    assert!(requests[1].start.starts_with("POST /api/v1/agent/run"));
    assert!(requests[2]
        .start
        .starts_with(&format!("GET /api/v1/messages/{key}/inspection")));
    assert!(requests[3]
        .start
        .starts_with(&format!("GET /api/v1/messages/{key}/inspection")));
    assert!(requests[4].start.starts_with("POST /api/v1/agent/run"));
    assert_eq!(requests[4].body, requests[1].body);
    assert_eq!(
        requests[4].headers.get("idempotency-key"),
        Some(&key.to_string())
    );
}

#[test]
fn receipt_check_never_posts_when_the_original_is_confirmed_absent() {
    let key = Uuid::new_v4();
    let conversation = Uuid::new_v4();
    let (origin, server) = server::start(vec![
        (200, session()),
        (
            404,
            json!({"error": {"code": "not_found", "message": "Message not found."}}),
        ),
    ]);
    let api = api_for(&origin);
    let mut chat = chat_for(api, Some(conversation));
    let (updates, received) = crossbeam_channel::unbounded();
    handle_check_send(&mut chat, &updates, "Synthetic text".into(), key).unwrap();
    let updates: Vec<Update> = received.try_iter().collect();
    assert_eq!(updates.len(), 1);
    assert!(matches!(updates[0], Update::SendNotSaved(_)));
    let requests = server.join().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests[1]
        .start
        .starts_with(&format!("GET /api/v1/messages/{key}/inspection")));
    assert!(requests
        .iter()
        .all(|request| !request.start.starts_with("POST ")));
}

#[test]
fn conversation_busy_refreshes_the_cross_device_run_and_preserves_the_reply() {
    let key = Uuid::new_v4();
    let conversation = Uuid::new_v4();
    let remote_message = stored_message(Uuid::new_v4(), conversation, "Remote message");
    let remote_run = run_json(Uuid::new_v4(), "awaiting_approval");
    let (origin, server) = server::start(vec![
        (200, session()),
        (
            409,
            json!({"error": {"code": "conversation_busy", "message": "Another Agent is replying in this conversation. Keep this draft until it finishes."}}),
        ),
        (
            200,
            page(
                conversation,
                vec![remote_message],
                vec![remote_run.clone()],
            ),
        ),
    ]);
    let api = api_for(&origin);
    let mut chat = chat_for(api, Some(conversation));
    let (updates, received) = crossbeam_channel::unbounded();
    handle_send_request(&mut chat, &updates, "Synthetic busy message".into(), key).unwrap();
    let updates: Vec<Update> = received.try_iter().collect();
    assert_eq!(updates.len(), 2);
    let Update::State(snapshot) = &updates[0] else {
        panic!("expected refreshed snapshot before send failure");
    };
    assert!(
        snapshot
            .run
            .as_ref()
            .is_some_and(|run| run.status == "awaiting_approval")
    );
    let Update::SendFailed(error) = &updates[1] else {
        panic!("expected confirmed busy failure");
    };
    assert_eq!(error.code, "conversation_busy");
    assert!(!error.retryable);
    let requests = server.join().unwrap();
    assert_eq!(requests.len(), 3);
    assert!(requests[1].start.starts_with("POST /api/v1/agent/run"));
    assert!(requests[2].start.starts_with("GET /api/v1/messages?"));
}

#[test]
fn refresh_applies_a_cross_device_run_and_repeated_poll_failures_pause() {
    let conversation = Uuid::new_v4();
    let run_id = Uuid::new_v4();
    let (origin, server) = server::start(vec![
        (200, session()),
        (
            200,
            page(
                conversation,
                vec![stored_message(Uuid::new_v4(), conversation, "Other device")],
                vec![run_json(run_id, "running")],
            ),
        ),
        (
            503,
            json!({"error": {"code": "temporarily_unavailable", "message": "Try again."}}),
        ),
        (
            503,
            json!({"error": {"code": "temporarily_unavailable", "message": "Try again."}}),
        ),
        (
            503,
            json!({"error": {"code": "temporarily_unavailable", "message": "Try again."}}),
        ),
        (
            503,
            json!({"error": {"code": "temporarily_unavailable", "message": "Try again."}}),
        ),
    ]);
    let api = api_for(&origin);
    let mut chat = chat_for(api, Some(conversation));
    chat.refresh(None, None).unwrap();
    assert!(
        chat.state
            .run
            .as_ref()
            .is_some_and(|run| run.id == run_id && run.active())
    );
    for _ in 0..4 {
        assert!(chat.poll().is_err());
    }
    assert_eq!(chat.poll_failures, 4);
    assert!(chat.poll_paused);
    let requests = server.join().unwrap();
    assert_eq!(requests.len(), 6);
    assert!(requests[1].start.starts_with("GET /api/v1/messages?"));
    assert!(requests[2]
        .start
        .starts_with(&format!("GET /api/v1/runs/{run_id}")));
}
