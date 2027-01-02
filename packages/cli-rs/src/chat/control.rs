use std::{collections::HashMap, io, sync::mpsc::Sender};

use crossterm::{
    clipboard::CopyToClipboard,
    event::{KeyCode, KeyEvent, KeyEventKind},
    execute,
};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

use crate::error::Failure;

use super::{
    App, Draft, SendState,
    commands::{self, Command},
    reply,
    service::{Conversation, Request, Snapshot, Target},
    service_closed, terminal_failure,
};

#[derive(Default)]
pub(super) struct Controls {
    pub panel: Option<Panel>,
    pub busy: bool,
    pub palette_selection: usize,
    pub palette_hidden: bool,
    drafts: HashMap<Option<Uuid>, (Draft, Option<Draft>)>,
}

pub(super) enum Panel {
    Help(usize),
    Guide(super::guide::Guide),
    Hotkeys,
    Status,
    Sessions(Picker),
}

#[derive(Default)]
pub(super) struct Picker {
    pub rows: Option<Vec<Conversation>>,
    pub query: String,
    pub selected: usize,
}

impl Picker {
    pub fn matches(&self) -> impl Iterator<Item = &Conversation> {
        let query = search_key(&self.query);
        self.rows.iter().flatten().filter(move |row| {
            row.title
                .as_deref()
                .is_some_and(|title| search_key(title).contains(&query))
                || row.id.to_string().contains(&query)
        })
    }
}

pub(super) fn search_key(text: &str) -> String {
    text.nfkc().flat_map(char::to_lowercase).collect()
}

impl App {
    pub(super) fn handle_command(
        &mut self,
        spec: &commands::Spec,
        argument: &str,
        requests: &Sender<Request>,
    ) -> Result<bool, Failure> {
        if (spec.arguments.is_empty() && !argument.is_empty())
            || (spec.arguments.starts_with('<') && argument.is_empty())
        {
            self.notice = Some(
                format!("Usage: /{} {}", spec.name, spec.arguments)
                    .trim_end()
                    .into(),
            );
            return Ok(false);
        }
        let target = match spec.command {
            Command::New => Some(Target::Fresh(
                (!argument.is_empty()).then(|| argument.to_owned()),
            )),
            Command::Main => Some(Target::Main),
            Command::Resume if !argument.is_empty() => match Uuid::parse_str(argument) {
                Ok(id) => Some(Target::Saved(id)),
                Err(_) => {
                    self.notice =
                        Some("Use /resume to find a conversation, or give its UUID.".into());
                    return Ok(false);
                }
            },
            _ => None,
        };
        if matches!(spec.command, Command::New | Command::Rename)
            && argument.encode_utf16().count() > 200
        {
            self.notice = Some("Choose a shorter title (up to 200 UTF-16 units).".into());
            return Ok(false);
        }

        self.draft = Draft::default();
        self.controls.palette_selection = 0;
        self.controls.palette_hidden = false;
        self.notice = None;
        if self.message_only && matches!(spec.command, Command::New | Command::Resume) {
            self.notice = Some(super::MESSAGE_ONLY_MAIN.into());
            return Ok(false);
        }
        if let Some(target) = target {
            self.switch(target, requests)?;
            return Ok(false);
        }
        match spec.command {
            Command::Help => self.controls.panel = Some(Panel::Help(0)),
            Command::Guide => {
                self.controls.panel = Some(Panel::Guide(super::guide::Guide::open(argument)))
            }
            Command::Hotkeys => self.controls.panel = Some(Panel::Hotkeys),
            Command::Status => self.controls.panel = Some(Panel::Status),
            Command::Exit => return Ok(true),
            Command::Resume => self.open_picker(requests)?,
            Command::Rename if matches!(self.send, SendState::Ready) => {
                self.request_command(Request::Rename(argument.into()), requests)?;
            }
            Command::Rename => {
                self.notice = Some("Resolve the current send before renaming.".into())
            }
            Command::Refresh
                if self.snapshot.is_some() && !self.read_busy && !self.controls.busy =>
            {
                self.enqueue_read(Request::Refresh, requests)?;
            }
            Command::Refresh => self.notice = Some("The conversation is loading.".into()),
            Command::Answer | Command::Skip => {
                let Some((id, batch)) = self
                    .snapshot
                    .as_ref()
                    .and_then(|s| s.run.as_ref())
                    .and_then(|r| Some((r.id, r.question.as_ref()?)))
                else {
                    self.notice = Some("No open question.".into());
                    return Ok(false);
                };
                if let Some(body) = batch.answer(argument) {
                    self.request_command(Request::Answer(id, body), requests)?;
                } else {
                    self.notice = Some(
                        "Use text or #1,2 for multiple choices. Separate replies with |.".into(),
                    );
                }
            }
            Command::Stop => self.stop_run(requests)?,
            Command::Retry
                if matches!(self.send, SendState::Retry(_))
                    && !self.active_run()
                    && !self.controls.busy =>
            {
                self.retry_or_swap(requests)?
            }
            Command::Retry => {
                self.notice = Some("There's no unconfirmed send ready to retry.".into())
            }
            Command::Copy => self.copy_reply()?,
            Command::New | Command::Main => unreachable!("conversation commands are handled above"),
        }
        Ok(false)
    }

    fn copy_reply(&mut self) -> Result<(), Failure> {
        let notice = {
            let selection = reply::copy_reply(self.snapshot.as_ref());
            if let reply::CopyReply::Text(text) = selection {
                execute!(io::stdout(), CopyToClipboard::to_clipboard_from(text))
                    .map_err(terminal_failure)?;
            }
            reply::copy_notice(&selection).to_owned()
        };
        self.notice = Some(notice);
        Ok(())
    }

    pub(super) fn stop_run(&mut self, requests: &Sender<Request>) -> Result<(), Failure> {
        let run = self
            .snapshot
            .as_ref()
            .and_then(|state| state.run.as_ref())
            .filter(|run| run.active());
        if let Some(run) = run {
            self.request_command(Request::Cancel(run.id), requests)?;
        } else {
            self.notice = Some(
                if matches!(self.send, SendState::Sending(_)) {
                    "Waiting for the send receipt. Use /stop once the run appears."
                } else {
                    "There is no active run in this conversation."
                }
                .into(),
            );
        }
        Ok(())
    }

    pub(super) fn open_picker(&mut self, requests: &Sender<Request>) -> Result<(), Failure> {
        if self.message_only {
            self.notice = Some(super::MESSAGE_ONLY_MAIN.into());
            return Ok(());
        }
        if self.request_command(Request::List, requests)? {
            self.controls.panel = Some(Panel::Sessions(Picker::default()));
        }
        Ok(())
    }

    fn request_command(
        &mut self,
        request: Request,
        requests: &Sender<Request>,
    ) -> Result<bool, Failure> {
        if self.controls.busy || self.snapshot.is_none() {
            self.notice = Some("Wait for the current operation to finish.".into());
            return Ok(false);
        }
        let pending = match &request {
            Request::List => "Loading conversations…",
            Request::Switch(_) => "Opening conversation…",
            Request::Rename(_) => "Saving conversation title…",
            Request::Cancel(_) => "Requesting cancellation…",
            _ => "Working…",
        };
        requests.send(request).map_err(|_| service_closed())?;
        self.controls.busy = true;
        self.notice = Some(pending.into());
        Ok(true)
    }

    fn switch(&mut self, target: Target, requests: &Sender<Request>) -> Result<(), Failure> {
        if !matches!(self.send, SendState::Ready) || self.active_run() {
            self.notice = Some(
                "Wait for this reply, use /stop, or resolve the unconfirmed send before switching."
                    .into(),
            );
        } else if self.conversation_id().is_none()
            && (!self.draft.is_empty() || self.deferred_draft.is_some())
        {
            self.notice = Some("Send the draft in this new conversation before switching.".into());
        } else if self.request_command(Request::Switch(target), requests)? {
            self.controls.panel = None;
        }
        Ok(())
    }

    pub(super) fn switched(&mut self, state: Snapshot) {
        if !self.draft.is_empty() || self.deferred_draft.is_some() {
            self.controls.drafts.insert(
                self.conversation_id(),
                (std::mem::take(&mut self.draft), self.deferred_draft.take()),
            );
        }
        let next = state
            .conversation
            .as_ref()
            .map(|conversation| conversation.id);
        (self.draft, self.deferred_draft) = self.controls.drafts.remove(&next).unwrap_or_default();
        self.draft_changed();
        self.snapshot = Some(state);
        self.controls.busy = false;
        self.read_busy = false;
        self.scroll = None;
        self.waiting_since = None;
        self.transcript.invalidate_history();
        self.notice = None;
    }

    pub(super) fn conversation_id(&self) -> Option<Uuid> {
        self.snapshot
            .as_ref()?
            .conversation
            .as_ref()
            .map(|conversation| conversation.id)
    }

    pub(super) fn panel_key(
        &mut self,
        key: KeyEvent,
        requests: &Sender<Request>,
    ) -> Result<(), Failure> {
        if key.code == KeyCode::Esc
            || (key.code == KeyCode::Enter
                && key.kind == KeyEventKind::Press
                && !matches!(self.controls.panel, Some(Panel::Sessions(_))))
        {
            self.controls.panel = None;
            return Ok(());
        }
        match self.controls.panel.as_mut() {
            Some(Panel::Sessions(picker)) => {
                let maximum = picker.matches().count().saturating_sub(1);
                match key.code {
                    KeyCode::Up => picker.selected = picker.selected.saturating_sub(1),
                    KeyCode::Down => picker.selected = (picker.selected + 1).min(maximum),
                    KeyCode::Enter if key.kind == KeyEventKind::Press => {
                        let id = picker.matches().nth(picker.selected).map(|row| row.id);
                        if let Some(id) = id {
                            self.switch(Target::Saved(id), requests)?;
                        }
                    }
                    KeyCode::Backspace => {
                        picker.query.pop();
                        picker.selected = 0;
                    }
                    KeyCode::Char(value)
                        if !value.is_control()
                            && key
                                .modifiers
                                .difference(crossterm::event::KeyModifiers::SHIFT)
                                .is_empty() =>
                    {
                        if picker.query.len() < 256 {
                            picker.query.push(value);
                            picker.selected = 0;
                        }
                    }
                    _ => {}
                }
            }
            Some(Panel::Guide(guide)) => guide.edit(key),
            Some(Panel::Help(offset)) => match key.code {
                KeyCode::Up | KeyCode::PageUp => *offset = offset.saturating_sub(1),
                KeyCode::Down | KeyCode::PageDown => {
                    *offset = (*offset + 1).min(commands::COMMANDS.len() - 1)
                }
                _ => {}
            },
            _ => {}
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::reply::CopyReply;
    use serde_json::{Value, json};

    fn snapshot(messages: Value, run: Option<Value>) -> Snapshot {
        Snapshot {
            messages: serde_json::from_value(messages).unwrap(),
            run: run.map(|run| serde_json::from_value(run).unwrap()),
            ..Snapshot::default()
        }
    }

    #[test]
    fn copy_never_falls_back_to_an_older_reply_when_the_latest_is_loading_or_withheld() {
        let withheld_id = Uuid::new_v4();
        let loading_id = Uuid::new_v4();
        let older = json!([{
            "id": Uuid::new_v4(), "role": "assistant", "status": "complete",
            "text": "SYNTHETIC_OLDER_REPLY"
        }]);

        let loading = snapshot(
            older.clone(),
            Some(json!({"id": Uuid::new_v4(), "status": "complete", "message_id": loading_id})),
        );
        assert_eq!(reply::copy_reply(Some(&loading)), CopyReply::Loading);
        let mut app = App { snapshot: Some(loading), ..App::default() };
        app.copy_reply().unwrap();
        let notice = app.notice.as_deref().unwrap();
        assert!(notice.contains("loading"), "{notice}");
        assert!(notice.contains("refresh"), "{notice}");

        let with_message = snapshot(
            json!([
                {"id": Uuid::new_v4(), "role": "assistant", "status": "complete", "text": "SYNTHETIC_OLDER_REPLY"},
                {
                    "id": withheld_id, "role": "assistant", "status": "complete", "text": "",
                    "evidence_state": "unavailable", "evidence_withheld": true
                }
            ]),
            Some(json!({"id": Uuid::new_v4(), "status": "complete", "message_id": withheld_id})),
        );
        assert_eq!(reply::copy_reply(Some(&with_message)), CopyReply::Withheld);
        let mut app = App { snapshot: Some(with_message), ..App::default() };
        app.copy_reply().unwrap();
        let notice = app.notice.as_deref().unwrap();
        assert!(notice.contains("latest reply is saved"), "{notice}");
        assert!(notice.contains("Tormie"), "{notice}");
        assert!(!notice.contains("SYNTHETIC_OLDER_REPLY"), "{notice}");

        let withheld_run = snapshot(
            older,
            Some(json!({
                "id": Uuid::new_v4(), "status": "complete", "partial_text": "",
                "evidence_withheld": true
            })),
        );
        assert_eq!(reply::copy_reply(Some(&withheld_run)), CopyReply::Withheld);
        let mut app = App { snapshot: Some(withheld_run), ..App::default() };
        app.copy_reply().unwrap();
        assert!(app.notice.as_deref().unwrap().contains("permission to show its text"));
    }

    #[test]
    fn copy_distinguishes_empty_failed_missing_and_exact_visible_replies() {
        let empty = snapshot(
            json!([
                {"id": Uuid::new_v4(), "role": "assistant", "status": "complete", "text": "SYNTHETIC_OLDER_REPLY"},
                {"id": Uuid::new_v4(), "role": "assistant", "status": "complete", "text": ""}
            ]),
            Some(json!({"id": Uuid::new_v4(), "status": "complete", "message_id": null})),
        );
        assert_eq!(reply::copy_reply(Some(&empty)), CopyReply::Empty);
        let mut app = App { snapshot: Some(empty), ..App::default() };
        app.copy_reply().unwrap();
        let notice = app.notice.as_deref().unwrap();
        assert!(notice.contains("saved") && notice.contains("no text to copy"), "{notice}");

        let failed = snapshot(
            json!([{"id": Uuid::new_v4(), "role": "user", "status": "complete", "text": "Synthetic question."}]),
            Some(json!({"id": Uuid::new_v4(), "status": "failed", "error": {"code": "synthetic_failure"}})),
        );
        assert_eq!(reply::copy_reply(Some(&failed)), CopyReply::Failed);
        let mut app = App { snapshot: Some(failed), ..App::default() };
        app.copy_reply().unwrap();
        let notice = app.notice.as_deref().unwrap();
        assert!(notice.contains("failed") && notice.contains("message was saved"), "{notice}");

        assert_eq!(reply::copy_reply(None), CopyReply::Loading);
        assert_eq!(
            reply::copy_reply(Some(&Snapshot::default())),
            CopyReply::Missing
        );

        let message_id = Uuid::new_v4();
        let visible = snapshot(
            json!([
                {"id": Uuid::new_v4(), "role": "assistant", "status": "complete", "text": "SYNTHETIC_OLDER_REPLY"},
                {"id": message_id, "role": "assistant", "status": "complete", "text": "SYNTHETIC_NEWEST_REPLY"}
            ]),
            Some(json!({"id": Uuid::new_v4(), "status": "complete", "message_id": message_id})),
        );
        assert_eq!(
            reply::copy_reply(Some(&visible)),
            CopyReply::Text("SYNTHETIC_NEWEST_REPLY")
        );
    }
}

#[cfg(test)]
mod status_tests {
    use super::*;
    use crate::chat::{App, Draft};
    use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};

    fn press(code: KeyCode) -> KeyEvent {
        KeyEvent::new(code, KeyModifiers::NONE)
    }

    #[test]
    fn slash_help_and_status_open_local_panels_without_sending() {
        let (requests, received) = std::sync::mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        for (command, status) in [
            ("/help", false),
            ("/status", true),
            ("/session", true),
            ("/sources", true),
            ("/mode", true),
        ] {
            app.draft = Draft::default();
            app.insert(command);
            assert!(!app.submit(&requests).unwrap(), "{command}");
            match (&app.controls.panel, status) {
                (Some(Panel::Help(0)), false) => {}
                (Some(Panel::Status), true) => {}
                _ => panic!("unexpected panel for {command}"),
            }
            assert!(received.try_recv().is_err(), "{command}");
            app.controls.panel = None;
        }
    }

    #[test]
    fn closing_status_or_guide_keeps_the_draft_and_sends_nothing() {
        let (requests, received) = std::sync::mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        app.insert("Synthetic unsent draft");
        app.controls.panel = Some(Panel::Status);
        app.key(press(KeyCode::Esc), &requests).unwrap();
        assert!(app.controls.panel.is_none());
        assert_eq!(app.draft.0.lines(), ["Synthetic unsent draft"]);
        assert!(received.try_recv().is_err());

        app.controls.panel = Some(Panel::Status);
        app.key(
            KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL),
            &requests,
        )
        .unwrap();
        assert!(app.controls.panel.is_none());
        assert_eq!(app.draft.0.lines(), ["Synthetic unsent draft"]);
        assert!(received.try_recv().is_err());

        app.key(press(KeyCode::F(1)), &requests).unwrap();
        for ch in "Notion".chars() {
            app.key(press(KeyCode::Char(ch)), &requests).unwrap();
        }
        app.key(press(KeyCode::Enter), &requests).unwrap();
        assert!(app.controls.panel.is_none());
        assert_eq!(app.draft.0.lines(), ["Synthetic unsent draft"]);
        assert!(received.try_recv().is_err());
    }

    #[test]
    fn asking_about_notion_is_not_intercepted_or_sent_automatically() {
        let (requests, received) = std::sync::mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        app.insert("Why can I not query Notion here?");
        assert!(!app.submit(&requests).unwrap());
        match received.try_recv().unwrap() {
            Request::Send { text, .. } => {
                assert_eq!(text, "Why can I not query Notion here?");
            }
            _ => panic!("expected an ordinary send request"),
        }
        assert!(received.try_recv().is_err());
        assert!(app.controls.panel.is_none());
    }
}
