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
        if self.snapshot.as_ref().is_some_and(|state| {
            state.run.as_ref().is_some_and(|run| {
                run.status == "complete"
                    && run
                        .message_id
                        .is_some_and(|id| !state.messages.iter().any(|message| message.id == id))
            })
        }) {
            self.notice = Some(
                "The latest saved reply is loading. Use /refresh if it stays unavailable.".into(),
            );
            return Ok(());
        }
        let text = self.snapshot.as_ref().and_then(|state| {
            state
                .messages
                .iter()
                .rev()
                .find(|message| message.role == "assistant")
                .and_then(|message| message.text.as_deref())
                .filter(|text| !text.is_empty())
        });
        self.notice = Some(
            match text {
                Some(text) => {
                    execute!(io::stdout(), CopyToClipboard::to_clipboard_from(text))
                        .map_err(terminal_failure)?;
                    "Clipboard request sent to your terminal."
                }
                None => "The latest saved Agent reply has no text available to copy.",
            }
            .into(),
        );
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
