use std::sync::mpsc;

use ratatui::{Terminal, backend::TestBackend};
use serde_json::{Value, json};
use uuid::Uuid;

use super::super::service::{Run, Snapshot, Update};
use super::super::{App, BusyKind, Draft, PollState, ReceiptState};

fn run(status: &str, error: Option<Value>) -> Run {
    serde_json::from_value(json!({
        "id": Uuid::new_v4(),
        "status": status,
        "message_id": null,
        "agent_name": null,
        "partial_text": "",
        "question": null,
        "todos": [],
        "metrics": {},
        "error": error,
    }))
    .unwrap()
}

fn app_with_run(status: &str, error: Option<Value>) -> App {
    App {
        snapshot: Some(Snapshot {
            run: Some(run(status, error)),
            ..Snapshot::default()
        }),
        ..App::default()
    }
}

fn sending_app() -> (App, mpsc::Sender<super::super::service::Request>) {
    let (requests, _received) = mpsc::channel();
    let mut app = App {
        snapshot: Some(Snapshot::default()),
        ..App::default()
    };
    app.insert("Synthetic message");
    app.submit(&requests).unwrap();
    (app, requests)
}

fn render_rows(app: &mut App, width: u16, height: u16) -> Vec<String> {
    let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
    terminal.draw(|frame| app.render(frame)).unwrap();
    terminal
        .backend()
        .buffer()
        .content()
        .chunks(width as usize)
        .map(|row| {
            row.iter()
                .map(|cell| cell.symbol())
                .collect::<String>()
                .trim_end()
                .to_owned()
        })
        .collect()
}

#[test]
fn run_status_explains_delayed_and_unconfirmed_sends() {
    let (mut app, _requests) = sending_app();
    assert_eq!(
        app.run_status(),
        "Sending to Tormie… F5 checks the receipt if stalled."
    );

    app.receive(Update::SendUnconfirmed(
        crate::error::Failure::operational("connection_failed", 0, "Check connectivity."),
    ))
    .unwrap();
    assert_eq!(
        app.run_status(),
        "Send unconfirmed. Press F6 to check the receipt; F5 refreshes."
    );
    assert_eq!(app.receipt, ReceiptState::Unknown);

    app.receive(Update::SendNotSaved(
        crate::error::Failure::operational(
            "message_not_saved",
            404,
            "Press F6 to retry.",
        ),
    ))
    .unwrap();
    assert_eq!(
        app.run_status(),
        "Not saved. Press F6 to retry the same message."
    );
    assert_eq!(app.receipt, ReceiptState::Missing);
}

#[test]
fn run_status_distinguishes_remote_and_local_busy_with_held_drafts() {
    let mut app = App {
        busy: BusyKind::Remote,
        ..App::default()
    };
    assert_eq!(
        app.run_status(),
        "Another device is replying. Press Enter when it finishes."
    );
    app.insert("Held draft");
    assert_eq!(
        app.run_status(),
        "Another device is replying. Draft kept; press Enter when it finishes."
    );
    app.deferred_draft = Some(Draft::default());
    assert_eq!(
        app.run_status(),
        "Another device is replying. Drafts kept; F6 swaps the held one."
    );

    app.busy = BusyKind::Local;
    assert_eq!(
        app.run_status(),
        "A reply is still running. Drafts kept; F6 swaps the held one."
    );
    app.deferred_draft = None;
    assert_eq!(
        app.run_status(),
        "A reply is still running. Draft kept; press Enter after it finishes."
    );
    app.draft = Draft::default();
    assert_eq!(
        app.run_status(),
        "A reply is still running. Press Enter after it finishes."
    );

    app.busy = BusyKind::Idle;
    app.deferred_draft = Some(Draft::default());
    assert_eq!(
        app.run_status(),
        "Another draft is held. Press F6 to switch drafts."
    );
    app.insert("current draft");
    assert_eq!(
        app.run_status(),
        "Draft ready. F6 swaps to the other held draft."
    );
}

#[test]
fn run_status_keeps_waiting_approval_and_the_second_draft_visible() {
    let mut app = app_with_run("awaiting_approval", None);
    assert_eq!(app.run_status(), "Waiting for approval in Tormie.");
    app.insert("next draft");
    assert_eq!(
        app.run_status(),
        "Waiting for approval in Tormie. Your draft is kept."
    );

    app.receive(Update::Run(run("waiting_for_agent", None)))
        .unwrap();
    assert_eq!(
        app.run_status(),
        "Waiting for the conversation’s Agent… Your draft is kept."
    );
    app.draft = Draft::default();
    assert_eq!(
        app.run_status(),
        "Waiting for the conversation’s Agent…"
    );

    app.receive(Update::Run(run("running", None))).unwrap();
    assert_eq!(app.run_status(), "Tormie is replying…");
    app.insert("next draft");
    assert_eq!(
        app.run_status(),
        "Tormie is replying. Your draft is ready for the next turn."
    );
    app.receive(Update::Run(run("complete", None))).unwrap();
    assert_eq!(
        app.run_status(),
        "Reply saved. Your draft is ready to send."
    );
}

#[test]
fn run_status_reports_interrupted_polling_without_claiming_live_progress() {
    let mut app = app_with_run("running", None);
    app.insert("next draft");
    app.receive(Update::PollFailed(
        crate::error::Failure::operational("connection_failed", 0, "Retry."),
        true,
    ))
    .unwrap();
    assert_eq!(app.poll, PollState::Reconnecting);
    assert_eq!(
        app.run_status(),
        "Reconnecting to the reply status. Press F5 to check now."
    );
    app.receive(Update::PollFailed(
        crate::error::Failure::operational("connection_failed", 0, "Retry."),
        false,
    ))
    .unwrap();
    assert_eq!(app.poll, PollState::Interrupted);
    assert_eq!(
        app.run_status(),
        "Reply status interrupted. Press F5 to check the run; your draft is kept."
    );
    app.receive(Update::Run(run("running", None))).unwrap();
    assert_eq!(app.poll, PollState::Live);
    assert_eq!(
        app.run_status(),
        "Tormie is replying. Your draft is ready for the next turn."
    );
}

#[test]
fn run_status_explains_unknown_tool_outcomes_before_retrying() {
    let app = app_with_run(
        "failed",
        Some(json!({"code": "tool_outcome_uncertain", "retryable": false})),
    );
    assert_eq!(
        app.run_status(),
        "A tool result is unknown. Check the service before retrying."
    );

    let app = app_with_run(
        "failed",
        Some(json!({"code": "tool_evidence_withheld", "retryable": false})),
    );
    assert_eq!(
        app.run_status(),
        "A tool result was withheld. Check the service receipt before retrying."
    );

    let app = app_with_run(
        "failed",
        Some(json!({"code": "remote_outcome_uncertain", "retryable": false})),
    );
    assert_eq!(
        app.run_status(),
        "The Mac Agent result is unknown. Check the service before retrying."
    );

    let app = app_with_run(
        "failed",
        Some(json!({"code": "provider_timeout", "retryable": true})),
    );
    assert_eq!(
        app.run_status(),
        "The Agent run failed (provider_timeout). The message was saved."
    );
}

#[test]
fn rendered_chat_surface_keeps_delivery_and_held_drafts_visible() {
    let (mut app, _requests) = sending_app();
    app.receive(Update::SendUnconfirmed(
        crate::error::Failure::operational("connection_failed", 0, "Check connectivity."),
    ))
    .unwrap();
    app.insert("Held second draft");
    let rows = render_rows(&mut app, 80, 24);
    let screen = rows.join("\n");
    assert!(screen.contains("Send unconfirmed"), "{screen}");
    assert!(screen.contains("Synthetic message"), "{screen}");
    assert!(screen.contains("Held second draft"), "{screen}");
    assert!(
        screen.contains("Send unconfirmed. Press F6 to check the receipt; F5 refreshes."),
        "{screen}"
    );
    println!("unconfirmed render:\n{}", rows.join("\n"));

    let mut busy = App {
        snapshot: Some(Snapshot {
            run: Some(run("awaiting_approval", None)),
            ..Snapshot::default()
        }),
        busy: BusyKind::Remote,
        ..App::default()
    };
    busy.insert("Draft kept in the composer");
    let rows = render_rows(&mut busy, 80, 24);
    let screen = rows.join("\n");
    assert!(screen.contains("Draft kept in the composer"), "{screen}");
    assert!(
        screen.contains("Another device is replying. Draft kept; press Enter when it finishes."),
        "{screen}"
    );
    println!("busy render:\n{}", rows.join("\n"));
}
