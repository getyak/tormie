mod commands;
mod control;
mod guide;
mod reply;
mod service;
mod view;

use std::io::{self, IsTerminal};
use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::{Duration, Instant};

use clap::Args;
use crossbeam_channel::{bounded, select, tick, unbounded};
use crossterm::cursor::Show;
use crossterm::event::{
    self, DisableBracketedPaste, EnableBracketedPaste, Event, KeyCode, KeyEvent, KeyEventKind,
    KeyModifiers,
};
use crossterm::execute;
use crossterm::terminal::LeaveAlternateScreen;
use ratatui::DefaultTerminal;
use ratatui::style::{Modifier, Style};
use ratatui_textarea::{TextArea, WrapMode};
use uuid::Uuid;

use crate::{api::Connection, error::Failure};

use self::service::{Request, Run, Snapshot, Update};

const MAX_DRAFT_BYTES: usize = 64 * 1024;
const RECEIPT_RECHECK: Duration = Duration::from_secs(4);
const MESSAGE_ONLY_MAIN: &str =
    "Message-only chat stays in Main. Reopen chat to switch conversations.";

#[derive(Args)]
#[command(
    after_help = "Inside chat, /help lists commands and /hotkeys lists shortcuts. Use F1 or /library to browse shell examples locally. The guide never runs a command or sends your draft."
)]
pub(crate) struct ChatArgs {
    /// Resume an existing conversation by its ID.
    #[arg(long, conflicts_with = "new")]
    conversation_id: Option<Uuid>,
    /// Start a new conversation when you send the first message.
    #[arg(long)]
    new: bool,
    /// Opt in to tools permitted by the current credential and Agent.
    #[arg(long)]
    tools: bool,
    /// Send each new message in Main without giving the Agent earlier context or tools.
    #[arg(long, conflicts_with_all = ["conversation_id", "new", "tools"])]
    message_only: bool,
}

impl ChatArgs {
    pub fn execute(self, connection: Connection, json: bool) -> Result<(), Failure> {
        if json
            || connection.token_stdin
            || !io::stdin().is_terminal()
            || !io::stdout().is_terminal()
        {
            return Err(Failure::input(
                "Chat requires an interactive terminal for stdin and stdout. Use a saved grant or TORMIE_TOKEN.",
            ));
        }
        let (requests, receive_requests) = mpsc::channel();
        let (send_updates, updates) = unbounded();
        let _restore = RestoreTerminal;
        let mut terminal = ratatui::try_init().map_err(terminal_failure)?;
        execute!(io::stdout(), EnableBracketedPaste).map_err(terminal_failure)?;
        let mut app = App {
            message_only: self.message_only,
            ..App::default()
        };
        thread::Builder::new()
            .name("tormie-chat-service".into())
            .spawn(move || service::serve(connection, self, receive_requests, send_updates))
            .map_err(terminal_failure)?;
        let input = TerminalInput::start()?;
        app.run(&mut terminal, requests, updates, &input.events)
    }
}

struct RestoreTerminal;

impl Drop for RestoreTerminal {
    fn drop(&mut self) {
        let _ = execute!(io::stdout(), DisableBracketedPaste);
        if ratatui::try_restore().is_err() {
            let _ = execute!(io::stdout(), LeaveAlternateScreen, Show);
        }
    }
}

struct TerminalInput {
    events: crossbeam_channel::Receiver<Result<Event, io::Error>>,
    stop: crossbeam_channel::Sender<()>,
    thread: Option<thread::JoinHandle<()>>,
}

impl TerminalInput {
    fn start() -> Result<Self, Failure> {
        let (send, events) = bounded(64);
        let (stop, stopped) = bounded(1);
        let thread = thread::Builder::new()
            .name("tormie-terminal-input".into())
            .spawn(move || {
                while stopped.try_recv().is_err() {
                    let event = match event::poll(Duration::from_millis(30)) {
                        Ok(false) => continue,
                        Ok(true) => event::read(),
                        Err(error) => Err(error),
                    };
                    let terminal_failed = event.is_err();
                    select! {
                        send(send, event) -> result => {
                            if result.is_err() || terminal_failed { break; }
                        }
                        recv(stopped) -> _ => break,
                    }
                }
            })
            .map_err(terminal_failure)?;
        Ok(Self {
            events,
            stop,
            thread: Some(thread),
        })
    }
}

impl Drop for TerminalInput {
    fn drop(&mut self) {
        let _ = self.stop.try_send(());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[derive(Default)]
struct App {
    message_only: bool,
    snapshot: Option<Snapshot>,
    controls: control::Controls,
    draft: Draft,
    deferred_draft: Option<Draft>,
    transcript: view::Transcript,
    waiting_since: Option<Instant>,
    send: SendState,
    receipt: ReceiptState,
    receipt_check_inflight: bool,
    last_receipt_check: Option<Instant>,
    busy: BusyKind,
    poll: PollState,
    notice: Option<String>,
    access_expired: bool,
    read_busy: bool,
    scroll: Option<usize>,
    visible_top: usize,
    end_top: usize,
    page_size: usize,
}

#[derive(Default)]
enum SendState {
    #[default]
    Ready,
    Sending(Submission),
    Retry(Submission),
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum ReceiptState {
    #[default]
    Unknown,
    Missing,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum BusyKind {
    #[default]
    Idle,
    Local,
    Remote,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum PollState {
    #[default]
    Live,
    Reconnecting,
    Interrupted,
}

struct Submission {
    key: Uuid,
    text: String,
    original_draft: Option<String>,
}

impl App {
    fn run(
        &mut self,
        terminal: &mut DefaultTerminal,
        requests: Sender<Request>,
        updates: crossbeam_channel::Receiver<Update>,
        input: &crossbeam_channel::Receiver<Result<Event, io::Error>>,
    ) -> Result<(), Failure> {
        let clock = tick(Duration::from_secs(1));
        loop {
            // Apply available service updates together so the send receipt and bubble replace
            // the local echo in the same frame.
            loop {
                match updates.try_recv() {
                    Ok(update) => self.receive(update)?,
                    Err(crossbeam_channel::TryRecvError::Empty) => break,
                    Err(crossbeam_channel::TryRecvError::Disconnected) => {
                        return Err(service_closed());
                    }
                }
            }
            self.flush_receipt_check(&requests)?;
            self.update_waiting();
            terminal
                .draw(|frame| self.render(frame))
                .map_err(terminal_failure)?;
            let idle = crossbeam_channel::never();
            let pulse = if self.waiting_since.is_some() || self.awaiting_receipt_recheck() {
                &clock
            } else {
                &idle
            };
            select! {
                recv(updates) -> update => self.receive(update.map_err(|_| service_closed())?)?,
                recv(input) -> event => match event
                    .map_err(|_| terminal_failure(io::Error::other("terminal input ended")))?
                    .map_err(terminal_failure)?
                {
                    Event::Key(key) if key.kind != KeyEventKind::Release => {
                        if self.key(key, &requests)? { return Ok(()); }
                    }
                    Event::Paste(text) => {
                        let text: String = text
                            .replace("\r\n", "\n")
                            .replace('\r', "\n")
                            .chars()
                            .filter(|c| matches!(c, '\n' | '\t') || !c.is_control())
                            .collect();
                        match &mut self.controls.panel {
                            Some(control::Panel::Sessions(picker)) if !text.contains('\n') => {
                                if picker.query.len() + text.len() < 256 {
                                    picker.query.push_str(&text);
                                    picker.selected = 0;
                                }
                            }
                            Some(_) => {}
                            None => self.insert(&text),
                        }
                    }
                    _ => {}
                },
                recv(pulse) -> _ => {},
            }
        }
    }

    fn update_waiting(&mut self) {
        if matches!(self.send, SendState::Sending(_)) || self.active_run() {
            self.waiting_since.get_or_insert_with(Instant::now);
        } else {
            self.waiting_since = None;
        }
    }

    fn active_run(&self) -> bool {
        self.snapshot
            .as_ref()
            .and_then(|state| state.run.as_ref())
            .is_some_and(Run::active)
    }

    fn receive(&mut self, update: Update) -> Result<(), Failure> {
        match update {
            Update::State(snapshot) => {
                self.apply_snapshot(snapshot);
                self.read_busy = false;
                self.settle_after_read();
            }
            Update::Refreshed(snapshot) => {
                self.apply_snapshot(snapshot);
                self.read_busy = false;
                self.poll = PollState::Live;
                self.settle_after_read();
            }
            Update::Synced(snapshot) => {
                self.apply_snapshot(snapshot);
                self.poll = PollState::Live;
                self.settle_after_read();
            }
            Update::SyncFailed(error) => {
                self.report_read_failure(&error);
            }
            Update::Run(run) => {
                let active = run.active();
                if let Some(snapshot) = &mut self.snapshot {
                    snapshot.run = Some(run);
                }
                self.poll = PollState::Live;
                if !active {
                    self.busy = BusyKind::Idle;
                }
                self.transcript.invalidate_tail();
                if self
                    .notice
                    .as_deref()
                    .is_some_and(|text| text.starts_with("Reconnecting to the running reply"))
                {
                    self.notice = None;
                }
                self.settle_after_read();
            }
            Update::Sent(snapshot) => {
                self.receive(Update::State(snapshot))?;
                self.send = SendState::Ready;
                self.receipt = ReceiptState::Unknown;
                self.receipt_check_inflight = false;
                self.last_receipt_check = None;
                self.busy = BusyKind::Idle;
                self.poll = PollState::Live;
                self.transcript.invalidate_tail();
                self.notice = None;
            }
            Update::SendFailed(error) => self.handle_send_failed(error),
            Update::SendUnconfirmed(error) => self.handle_send_unconfirmed(error),
            Update::SendNotSaved(error) => self.handle_send_not_saved(error),
            Update::ReadFailed(error) => {
                self.report_read_failure(&error);
                self.read_busy = false;
            }
            Update::PollFailed(error, true) => {
                if error.http_status == 401 {
                    self.access_expired = true;
                }
                self.poll = PollState::Reconnecting;
                if self.notice.as_deref().is_some_and(|notice| {
                    notice.starts_with("Reply status interrupted.")
                        || notice.starts_with("Reconnecting to the reply status.")
                }) {
                    self.notice = Some(
                        "Reconnecting to the reply status. Press F5 to check now; your draft is kept."
                            .into(),
                    );
                }
            }
            Update::PollFailed(error, false) => {
                if error.http_status == 401 {
                    self.access_expired = true;
                }
                self.poll = PollState::Interrupted;
                if self.notice.as_deref().is_some_and(|notice| {
                    notice.starts_with("Reply status interrupted.")
                        || notice.starts_with("Reconnecting to the reply status.")
                }) {
                    self.notice = Some(
                        "Reply status interrupted. Press F5 to check the run; your draft is kept."
                            .into(),
                    );
                }
            }
            Update::Listed(rows) => {
                self.controls.busy = false;
                self.notice = None;
                if let Some(control::Panel::Sessions(picker)) = &mut self.controls.panel {
                    picker.rows = Some(rows);
                    picker.selected = 0;
                }
            }
            Update::Switched(snapshot) => {
                self.busy = BusyKind::Idle;
                self.poll = PollState::Live;
                self.receipt = ReceiptState::Unknown;
                self.receipt_check_inflight = false;
                self.last_receipt_check = None;
                self.switched(snapshot);
            }
            Update::CommandDone(snapshot) => {
                self.controls.busy = false;
                self.notice = None;
                self.poll = PollState::Live;
                self.receive(Update::State(snapshot))?;
            }
            Update::CommandFailed(error) => {
                self.access_expired |= error.http_status == 401;
                self.controls.busy = false;
                if matches!(self.controls.panel, Some(control::Panel::Sessions(_))) {
                    self.controls.panel = None;
                }
                self.notice = Some(if error.retryable {
                    format!(
                        "Could not confirm the action. Press F5 to check the conversation. ({})",
                        error.code
                    )
                } else {
                    error_notice(&error)
                });
            }
            Update::OpenFailed(error) => return Err(error),
        }
        Ok(())
    }

    fn settle_after_read(&mut self) {
        if self.poll == PollState::Live
            && self.notice.as_deref().is_some_and(|notice| {
                notice.starts_with("Reply status interrupted.")
                    || notice.starts_with("Reconnecting to the reply status.")
            })
        {
            self.notice = None;
        }
        if !self.active_run() {
            self.busy = BusyKind::Idle;
        }
        if self.active_run() || self.busy != BusyKind::Idle {
            return;
        }
        let send_ready = matches!(self.send, SendState::Ready);
        if let Some(notice) = self.notice.as_deref() {
            let resolved = notice.starts_with("Reply in progress.")
                || notice.starts_with("Another device is replying.")
                || notice.starts_with("Reply status interrupted.")
                || notice.starts_with("Reconnecting to the reply status.")
                || notice.starts_with("Wait for the current reply before retrying")
                || (send_ready && notice.starts_with("Tormie is still replying."));
            if resolved {
                self.notice = None;
            }
        }
    }

    fn handle_send_failed(&mut self, error: Failure) {
        self.access_expired |= error.http_status == 401;
        let state = std::mem::replace(&mut self.send, SendState::Ready);
        match state {
            SendState::Sending(submission) | SendState::Retry(submission) => {
                if error.retryable {
                    self.send = SendState::Retry(submission);
                    self.receipt = ReceiptState::Unknown;
                    self.receipt_check_inflight = false;
                    self.last_receipt_check = Some(Instant::now());
                    self.transcript.invalidate_tail();
                    self.notice = Some(
                        "Send unconfirmed. Press F6 to check the receipt; F5 refreshes.".into(),
                    );
                } else {
                    let next = std::mem::take(&mut self.draft);
                    if !next.is_empty() {
                        self.deferred_draft = Some(next);
                    }
                    self.draft
                        .0
                        .insert_str(submission.original_draft.unwrap_or(submission.text));
                    self.receipt = ReceiptState::Unknown;
                    self.receipt_check_inflight = false;
                    self.last_receipt_check = None;
                    self.busy = match error.code.as_str() {
                        "conversation_busy" => BusyKind::Remote,
                        "run_in_progress" => BusyKind::Local,
                        _ => self.busy,
                    };
                    self.transcript.invalidate_tail();
                    self.notice = if matches!(
                        error.code.as_str(),
                        "conversation_busy" | "run_in_progress"
                    ) {
                        None
                    } else if self.deferred_draft.is_some() {
                        Some(format!(
                            "{} Next draft held. F6 swaps drafts.",
                            error_notice(&error)
                        ))
                    } else {
                        Some(error_notice(&error))
                    };
                }
            }
            SendState::Ready => {}
        }
    }

    fn handle_send_unconfirmed(&mut self, error: Failure) {
        self.access_expired |= error.http_status == 401;
        let state = std::mem::replace(&mut self.send, SendState::Ready);
        match state {
            SendState::Sending(submission) => {
                self.send = SendState::Retry(submission);
                self.transcript.invalidate_tail();
            }
            SendState::Retry(submission) => self.send = SendState::Retry(submission),
            SendState::Ready => return,
        }
        self.receipt = ReceiptState::Unknown;
        self.receipt_check_inflight = false;
        self.last_receipt_check = Some(Instant::now());
        self.notice = Some(if error.code == "receipt_mismatch" {
            "Send unconfirmed. The saved message does not match; press F5 to recheck.".into()
        } else {
            "Send unconfirmed. Press F6 to check the receipt; F5 refreshes.".into()
        });
    }

    fn handle_send_not_saved(&mut self, error: Failure) {
        self.access_expired |= error.http_status == 401;
        let state = std::mem::replace(&mut self.send, SendState::Ready);
        match state {
            SendState::Sending(submission) => {
                self.send = SendState::Retry(submission);
                self.transcript.invalidate_tail();
            }
            SendState::Retry(submission) => self.send = SendState::Retry(submission),
            SendState::Ready => return,
        }
        self.receipt = ReceiptState::Missing;
        self.receipt_check_inflight = false;
        self.last_receipt_check = Some(Instant::now());
        self.notice = Some("Not saved. Press F6 to retry the same message.".into());
    }

    fn awaiting_receipt_recheck(&self) -> bool {
        matches!(self.send, SendState::Retry(_))
            && self.receipt == ReceiptState::Unknown
            && !self.receipt_check_inflight
            && !self.read_busy
            && !self.controls.busy
            && !self.access_expired
    }

    fn flush_receipt_check(&mut self, requests: &Sender<Request>) -> Result<(), Failure> {
        if !self.awaiting_receipt_recheck() {
            return Ok(());
        }
        if self
            .last_receipt_check
            .is_some_and(|last| last.elapsed() < RECEIPT_RECHECK)
        {
            return Ok(());
        }
        let SendState::Retry(submission) = &self.send else {
            return Ok(());
        };
        requests
            .send(Request::CheckSend {
                text: submission.text.clone(),
                key: submission.key,
            })
            .map_err(|_| service_closed())?;
        self.receipt_check_inflight = true;
        self.last_receipt_check = Some(Instant::now());
        Ok(())
    }

    fn apply_snapshot(&mut self, snapshot: Snapshot) {
        if self
            .snapshot
            .as_ref()
            .and_then(|previous| previous.messages.last())
            .is_some_and(|last| {
                !snapshot
                    .messages
                    .iter()
                    .any(|message| message.id == last.id)
            })
        {
            self.scroll = None;
        }
        self.snapshot = Some(snapshot);
        self.access_expired = false;
        self.transcript.invalidate_history();
    }

    fn report_read_failure(&mut self, error: &Failure) {
        self.access_expired |= error.http_status == 401;
        self.notice = Some(format!("{} Press F5 to refresh.", error_notice(error)));
    }

    fn key(&mut self, key: KeyEvent, requests: &Sender<Request>) -> Result<bool, Failure> {
        let control = key.modifiers.contains(KeyModifiers::CONTROL);
        if control && matches!(key.code, KeyCode::Char('c' | 'd')) {
            if self.controls.panel.take().is_some() {
                return Ok(false);
            }
            return Ok(true);
        }
        if self.controls.panel.is_some() {
            self.panel_key(key, requests)?;
            return Ok(false);
        }
        if key.code == KeyCode::F(1) && key.kind == KeyEventKind::Press {
            self.controls.panel = Some(control::Panel::Guide(guide::Guide::default()));
            return Ok(false);
        }
        if control && key.code == KeyCode::Char('p') && key.kind == KeyEventKind::Press {
            self.open_picker(requests)?;
            return Ok(false);
        }
        let suggestions = self.command_suggestions();
        if !suggestions.is_empty() {
            match key.code {
                KeyCode::Up => {
                    self.controls.palette_selection =
                        self.controls.palette_selection.saturating_sub(1);
                    return Ok(false);
                }
                KeyCode::Down => {
                    self.controls.palette_selection =
                        (self.controls.palette_selection + 1).min(suggestions.len() - 1);
                    return Ok(false);
                }
                KeyCode::Tab if key.kind == KeyEventKind::Press => {
                    let spec =
                        suggestions[self.controls.palette_selection.min(suggestions.len() - 1)];
                    self.draft = Draft::default();
                    self.insert(&format!(
                        "/{}{}",
                        spec.name,
                        if spec.arguments.starts_with('<') {
                            " "
                        } else {
                            ""
                        }
                    ));
                    return Ok(false);
                }
                KeyCode::Esc => {
                    self.controls.palette_hidden = true;
                    return Ok(false);
                }
                _ => {}
            }
        }
        match key.code {
            KeyCode::Esc
                if key.kind == KeyEventKind::Press
                    && self.draft.is_empty()
                    && self.active_run() =>
            {
                self.stop_run(requests)?;
            }
            KeyCode::F(5) => {
                if key.kind == KeyEventKind::Press
                    && self.snapshot.is_some()
                    && !self.read_busy
                    && !self.controls.busy
                {
                    if matches!(self.send, SendState::Retry(_)) {
                        self.last_receipt_check = None;
                    }
                    self.enqueue_read(Request::Refresh, requests)?;
                }
            }
            KeyCode::F(6) => {
                if key.kind == KeyEventKind::Press && !self.controls.busy {
                    self.retry_or_swap(requests)?;
                }
            }
            KeyCode::PageUp => {
                if self.visible_top == 0
                    && self.snapshot.as_ref().is_some_and(|state| state.older)
                    && !self.read_busy
                    && !self.controls.busy
                {
                    self.enqueue_read(Request::Older, requests)?;
                }
                self.scroll = Some(self.visible_top.saturating_sub(self.page_size));
            }
            KeyCode::PageDown => {
                let next = self.visible_top.saturating_add(self.page_size);
                self.scroll = (next < self.end_top).then_some(next);
            }
            KeyCode::End if control => self.scroll = None,
            KeyCode::Enter if key.modifiers.is_empty() => {
                if key.kind == KeyEventKind::Press {
                    return self.submit(requests);
                }
            }
            KeyCode::Char('j') if control => self.insert("\n"),
            KeyCode::Char('z') if control => {
                if self.draft.0.undo() {
                    self.draft_changed();
                }
            }
            KeyCode::Enter
                if key
                    .modifiers
                    .intersects(KeyModifiers::SHIFT | KeyModifiers::ALT) =>
            {
                self.insert("\n");
            }
            KeyCode::Char(character) if character.is_control() => {}
            _ if !key
                .modifiers
                .intersects(KeyModifiers::SUPER | KeyModifiers::HYPER | KeyModifiers::META) =>
            {
                if self.draft.0.input(key) {
                    if self.draft.len() > MAX_DRAFT_BYTES {
                        self.draft.0.undo();
                        self.notice = Some("The draft exceeds the 64 KiB message limit.".into());
                    }
                    self.draft_changed();
                }
            }
            _ => {}
        }
        Ok(false)
    }

    fn enqueue_read(
        &mut self,
        request: Request,
        requests: &Sender<Request>,
    ) -> Result<(), Failure> {
        requests.send(request).map_err(|_| service_closed())?;
        self.read_busy = true;
        self.notice = None;
        Ok(())
    }

    fn submit(&mut self, requests: &Sender<Request>) -> Result<bool, Failure> {
        let original = self.draft.0.lines().join("\n");
        let text = match commands::parse(&original) {
            commands::Input::Command(spec, argument) => {
                return self.handle_command(spec, argument, requests);
            }
            commands::Input::Unknown => {
                self.notice = Some(
                    "Unknown chat command. Use /help, or add another / to send it as text.".into(),
                );
                return Ok(false);
            }
            commands::Input::Message(text) => text,
        };
        if self.snapshot.is_none()
            || self.access_expired
            || self.controls.busy
            || text.trim().is_empty()
        {
            return Ok(false);
        }
        if !matches!(self.send, SendState::Ready) {
            self.notice = Some(if matches!(self.send, SendState::Sending(_)) {
                "Message still sending. Your next draft is kept here.".into()
            } else {
                match self.receipt {
                    ReceiptState::Missing => {
                        "Send not saved yet. Press F6 to retry; your next draft is kept here."
                            .into()
                    }
                    ReceiptState::Unknown => {
                        "Resolve the unconfirmed send first. Your next draft is kept here."
                            .into()
                    }
                }
            });
            return Ok(false);
        }
        if self.active_run() || self.busy != BusyKind::Idle {
            self.notice = Some(if self.busy == BusyKind::Remote {
                "Another device is replying. Your draft is kept; press Enter after it finishes."
                    .into()
            } else if self.active_run() && self.poll == PollState::Interrupted {
                "Reply status interrupted. Press F5 to check the run; your draft is kept.".into()
            } else if self.active_run() && self.poll == PollState::Reconnecting {
                "Reconnecting to the reply status. Press F5 to check now; your draft is kept."
                    .into()
            } else {
                "Reply in progress. Your draft is kept; press Enter after it finishes.".into()
            });
            return Ok(false);
        }
        self.enqueue_send(
            Submission {
                key: Uuid::new_v4(),
                original_draft: (text != original).then(|| original.clone()),
                text: text.into_owned(),
            },
            requests,
        )?;
        self.draft = self.deferred_draft.take().unwrap_or_default();
        self.draft_changed();
        Ok(false)
    }

    fn command_suggestions(&self) -> Vec<&'static commands::Spec> {
        if self.controls.palette_hidden || self.draft.0.lines().len() != 1 {
            return Vec::new();
        }
        commands::suggestions(&self.draft.0.lines()[0])
    }

    fn draft_changed(&mut self) {
        self.controls.palette_selection = 0;
        self.controls.palette_hidden = false;
    }

    fn retry_or_swap(&mut self, requests: &Sender<Request>) -> Result<(), Failure> {
        if matches!(self.send, SendState::Retry(_)) {
            if self.access_expired || self.controls.busy {
                return Ok(());
            }
            if self.receipt_check_inflight {
                self.notice =
                    Some("Checking the saved message; try again in a moment.".into());
                return Ok(());
            }
            if self.active_run() || self.busy != BusyKind::Idle {
                self.notice = Some(
                    "Wait for the current reply before retrying the unconfirmed send.".into(),
                );
                return Ok(());
            }
            let SendState::Retry(submission) = std::mem::take(&mut self.send) else {
                return Ok(());
            };
            requests
                .send(Request::Retry {
                    text: submission.text.clone(),
                    key: submission.key,
                })
                .map_err(|_| service_closed())?;
            self.send = SendState::Sending(submission);
            self.receipt = ReceiptState::Unknown;
            self.receipt_check_inflight = false;
            self.scroll = None;
            self.notice = Some("Checking the send receipt before retrying…".into());
            self.transcript.invalidate_tail();
        } else if let Some(deferred) = &mut self.deferred_draft {
            std::mem::swap(deferred, &mut self.draft);
            self.notice = None;
        }
        Ok(())
    }

    fn enqueue_send(
        &mut self,
        submission: Submission,
        requests: &Sender<Request>,
    ) -> Result<(), Failure> {
        requests
            .send(Request::Send {
                text: submission.text.clone(),
                key: submission.key,
            })
            .map_err(|_| service_closed())?;
        self.send = SendState::Sending(submission);
        self.receipt = ReceiptState::Unknown;
        self.receipt_check_inflight = false;
        self.last_receipt_check = None;
        self.scroll = None;
        self.notice = None;
        self.transcript.invalidate_tail();
        Ok(())
    }

    fn insert(&mut self, text: &str) {
        if self.draft.len() + text.len() > MAX_DRAFT_BYTES {
            self.notice = Some("The draft exceeds the 64 KiB message limit.".into());
            return;
        }
        if self.draft.0.insert_str(text) {
            self.draft_changed();
        }
    }
}

struct Draft(TextArea<'static>);

impl Default for Draft {
    fn default() -> Self {
        let mut editor = TextArea::default();
        editor.set_cursor_line_style(Style::default());
        editor.set_cursor_style(Style::default().add_modifier(Modifier::REVERSED | Modifier::BOLD));
        editor.set_placeholder_text("Write a message…");
        editor.set_placeholder_style(Style::default().add_modifier(Modifier::DIM));
        editor.set_wrap_mode(WrapMode::WordOrGlyph);
        Self(editor)
    }
}

impl Draft {
    fn len(&self) -> usize {
        let lines = self.0.lines();
        lines.iter().map(String::len).sum::<usize>() + lines.len().saturating_sub(1)
    }

    fn is_empty(&self) -> bool {
        self.0.lines().len() == 1 && self.0.lines()[0].is_empty()
    }
}

fn error_notice(error: &Failure) -> String {
    format!("{} ({}) {}", error.message, error.code, error.next_action)
}

fn terminal_failure(_: io::Error) -> Failure {
    Failure::operational(
        "terminal_unavailable",
        0,
        "Open an interactive terminal and retry.",
    )
}

fn service_closed() -> Failure {
    Failure::operational(
        "chat_disconnected",
        0,
        "Reopen the conversation to check saved messages.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_retry_reuses_the_key_and_exact_draft() {
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        app.insert("多轮聊天\nKeep  spaces");
        app.submit(&requests).unwrap();
        app.submit(&requests).unwrap();
        let Request::Send { text, key } = received.try_recv().unwrap() else {
            panic!("missing send")
        };
        assert!(received.try_recv().is_err());
        app.receive(Update::SendFailed(Failure::operational(
            "connection_lost",
            0,
            "Retry.",
        )))
        .unwrap();
        app.insert("next draft");
        app.retry_or_swap(&requests).unwrap();
        let Request::Retry {
            text: retried,
            key: retry_key,
        } = received.try_recv().unwrap()
        else {
            panic!("missing retry")
        };
        assert_eq!(retried, text);
        assert_eq!(retry_key, key);
        app.receive(Update::Sent(Snapshot::default())).unwrap();
        assert_eq!(app.draft.0.lines(), ["next draft"]);
    }

    #[test]
    fn a_local_draft_is_not_sent_while_the_agent_is_replying() {
        let (requests, received) = mpsc::channel();
        let run = Run {
            id: Uuid::new_v4(),
            status: "running".into(),
            message_id: None,
            agent_name: None,
            partial_text: String::new(),
            question: None,
            todos: vec![],
            metrics: serde_json::Value::Null,
            error: None,
            evidence_withheld: false,
            evidence_state: None,
        };
        let mut app = App {
            snapshot: Some(Snapshot {
                run: Some(run),
                ..Snapshot::default()
            }),
            ..App::default()
        };
        app.insert("draft for the next turn");
        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["draft for the next turn"]);
    }

    #[test]
    fn unicode_editing_and_display_keep_terminal_commands_inert() {
        let mut app = App::default();
        app.insert("你好🙂");
        app.draft
            .0
            .input(KeyEvent::new(KeyCode::Left, KeyModifiers::NONE));
        app.draft
            .0
            .input(KeyEvent::new(KeyCode::Backspace, KeyModifiers::NONE));
        assert_eq!(app.draft.0.lines(), ["你🙂"]);
        app.insert("\t  多行\n\nnext  ");
        assert_eq!(app.draft.0.lines(), ["你\t  多行", "", "next  🙂"]);
        assert_eq!(
            view::clean_text("a\x1b]52;clipboard\u{7}\n b"),
            "a]52;clipboard\n b"
        );
    }

    #[test]
    fn a_rejected_send_restores_the_message_and_keeps_the_next_draft() {
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        app.insert("original message");
        app.submit(&requests).unwrap();
        app.insert("next draft");
        app.receive(Update::SendFailed(Failure::input("Rejected.")))
            .unwrap();
        assert_eq!(app.draft.0.lines(), ["original message"]);
        app.retry_or_swap(&requests).unwrap();
        assert_eq!(app.draft.0.lines(), ["next draft"]);
        app.retry_or_swap(&requests).unwrap();
        app.submit(&requests).unwrap();
        assert_eq!(app.draft.0.lines(), ["next draft"]);
        assert_eq!(received.try_iter().count(), 2);
    }

    #[test]
    fn holding_enter_does_not_send_or_edit_the_next_draft() {
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        app.insert("draft");
        app.key(
            KeyEvent::new_with_kind(KeyCode::Enter, KeyModifiers::NONE, KeyEventKind::Repeat),
            &requests,
        )
        .unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["draft"]);
    }

    #[test]
    fn guide_filtering_preserves_the_draft_and_issues_no_requests() {
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            message_only: true,
            ..App::default()
        };
        app.insert("Synthetic draft");
        let press = |code| KeyEvent::new(code, KeyModifiers::NONE);
        app.key(press(KeyCode::F(1)), &requests).unwrap();
        for ch in "ＭＥＭＯＲＹ".chars() {
            app.key(press(KeyCode::Char(ch)), &requests).unwrap();
        }
        let Some(control::Panel::Guide(guide)) = &app.controls.panel else {
            panic!("expected local guide");
        };
        assert_eq!(guide.matches().next().unwrap().topic, "Memory");
        app.key(
            KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL),
            &requests,
        )
        .unwrap();
        app.key(press(KeyCode::Down), &requests).unwrap();
        app.key(press(KeyCode::Enter), &requests).unwrap();
        assert!(app.controls.panel.is_none());
        assert_eq!(app.draft.0.lines(), ["Synthetic draft"]);
        assert!(received.try_recv().is_err());
    }

    #[test]
    fn local_commands_never_submit_as_agent_messages() {
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        for command in [
            "/help",
            "/status",
            "/hotkeys",
            "/library",
            "/cli memory",
            "/typo",
            "/exit",
        ] {
            app.draft = Draft::default();
            app.insert(command);
            assert_eq!(app.submit(&requests).unwrap(), command == "/exit");
            assert!(received.try_recv().is_err(), "{command}");
        }
        app.draft = Draft::default();
        app.insert("//exit");
        assert!(!app.submit(&requests).unwrap());
        assert!(
            matches!(received.try_recv().unwrap(), Request::Send { text, .. } if text == "/exit")
        );
        app.receive(Update::SendFailed(Failure::input("Rejected.")))
            .unwrap();
        assert_eq!(app.draft.0.lines(), ["//exit"]);
        assert!(!app.submit(&requests).unwrap());
        assert!(
            matches!(received.try_recv().unwrap(), Request::Send { text, .. } if text == "/exit")
        );
    }

    #[test]
    fn switching_saved_conversations_restores_each_draft() {
        let conversation = |id| Snapshot {
            conversation: Some(service::Conversation { id, title: None }),
            ..Snapshot::default()
        };
        let first = Uuid::new_v4();
        let second = Uuid::new_v4();
        let mut app = App {
            snapshot: Some(conversation(first)),
            ..App::default()
        };
        app.insert("first private draft");
        app.switched(conversation(second));
        assert!(app.draft.is_empty());
        app.insert("second private draft");
        app.switched(conversation(first));
        assert_eq!(app.draft.0.lines(), ["first private draft"]);
        app.switched(conversation(second));
        assert_eq!(app.draft.0.lines(), ["second private draft"]);
        app.switched(Snapshot::default());
        app.insert("Typed while opening a saved conversation");
        app.switched(conversation(second));
        assert_eq!(app.draft.0.lines(), ["second private draft"]);
        app.switched(Snapshot::default());
        assert_eq!(
            app.draft.0.lines(),
            ["Typed while opening a saved conversation"]
        );
    }

    fn synthetic_run(id: Uuid, status: &str, error: Option<serde_json::Value>) -> Run {
        serde_json::from_value(serde_json::json!({
            "id": id,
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

    fn synthetic_message(id: Uuid, role: &str, text: &str) -> service::Message {
        serde_json::from_value(serde_json::json!({
            "id": id,
            "role": role,
            "text": text,
        }))
        .unwrap()
    }

    fn synthetic_snapshot(
        conversation: Uuid,
        run: Option<Run>,
        messages: Vec<service::Message>,
    ) -> Snapshot {
        Snapshot {
            conversation: Some(service::Conversation {
                id: conversation,
                title: None,
            }),
            messages,
            run,
            ..Snapshot::default()
        }
    }

    #[test]
    fn continuous_input_delivers_each_message_once_and_keeps_the_next_draft() {
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(Snapshot::default()),
            ..App::default()
        };
        app.insert("first message");
        app.submit(&requests).unwrap();
        let Request::Send {
            text: first_text,
            key: first_key,
        } = received.try_recv().unwrap()
        else {
            panic!("missing first send");
        };
        assert_eq!(first_text, "first message");

        app.insert("second draft");
        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["second draft"]);
        assert!(app.notice.as_deref().unwrap().contains("still sending"));

        app.receive(Update::Sent(synthetic_snapshot(
            Uuid::new_v4(),
            Some(synthetic_run(Uuid::new_v4(), "running", None)),
            vec![synthetic_message(first_key, "user", "first message")],
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Ready));
        assert_eq!(app.draft.0.lines(), ["second draft"]);

        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["second draft"]);
        assert!(
            app.notice
                .as_deref()
                .unwrap()
                .starts_with("Reply in progress.")
        );

        app.receive(Update::Run(synthetic_run(
            Uuid::new_v4(),
            "complete",
            None,
        )))
        .unwrap();
        assert!(app.notice.is_none());
        app.submit(&requests).unwrap();
        let Request::Send {
            text: second_text,
            key: second_key,
        } = received.try_recv().unwrap()
        else {
            panic!("missing second send");
        };
        assert_eq!(second_text, "second draft");
        assert_ne!(second_key, first_key);
        assert!(app.draft.is_empty());
        assert!(received.try_recv().is_err());
    }

    #[test]
    fn conversation_busy_keeps_the_draft_and_requires_a_manual_resend() {
        let conversation = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(conversation, None, vec![])),
            ..App::default()
        };
        app.insert("busy question");
        app.submit(&requests).unwrap();
        let Request::Send {
            key: first_key, ..
        } = received.try_recv().unwrap()
        else {
            panic!("missing busy send");
        };
        app.insert("next edit");
        app.receive(Update::SendFailed(Failure::operational(
            "conversation_busy",
            409,
            "Keep this draft until it finishes.",
        )))
        .unwrap();
        assert_eq!(app.draft.0.lines(), ["busy question"]);
        assert!(
            app.deferred_draft
                .as_ref()
                .is_some_and(|draft| draft.0.lines() == ["next edit"])
        );
        assert_eq!(app.busy, BusyKind::Remote);
        assert!(app.notice.is_none());
        assert!(received.try_recv().is_err());

        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["busy question"]);
        assert!(
            app.notice
                .as_deref()
                .unwrap()
                .starts_with("Another device is replying.")
        );

        let remote = synthetic_run(Uuid::new_v4(), "running", None);
        app.receive(Update::Synced(synthetic_snapshot(
            conversation,
            Some(remote),
            vec![],
        )))
        .unwrap();
        assert_eq!(app.busy, BusyKind::Remote);
        app.receive(Update::Synced(synthetic_snapshot(
            conversation,
            Some(synthetic_run(Uuid::new_v4(), "complete", None)),
            vec![],
        )))
        .unwrap();
        assert_eq!(app.busy, BusyKind::Idle);
        assert!(app.notice.is_none());
        assert!(received.try_recv().is_err());

        app.submit(&requests).unwrap();
        let Request::Send { text, key } = received.try_recv().unwrap() else {
            panic!("missing manual resend");
        };
        assert_eq!(text, "busy question");
        assert_ne!(key, first_key);
        assert_eq!(app.draft.0.lines(), ["next edit"]);
        assert!(app.deferred_draft.is_none());
    }

    #[test]
    fn unknown_send_checks_the_original_receipt_instead_of_replaying() {
        let conversation = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(conversation, None, vec![])),
            ..App::default()
        };
        app.insert("uncertain message");
        app.submit(&requests).unwrap();
        let Request::Send { key, .. } = received.try_recv().unwrap() else {
            panic!("missing initial send");
        };
        app.insert("second draft");
        app.receive(Update::SendUnconfirmed(Failure::operational(
            "connection_failed",
            0,
            "Check connectivity.",
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Retry(_)));
        assert_eq!(app.receipt, ReceiptState::Unknown);
        assert_eq!(app.draft.0.lines(), ["second draft"]);
        assert!(received.try_recv().is_err());

        app.flush_receipt_check(&requests).unwrap();
        assert!(received.try_recv().is_err());
        app.last_receipt_check =
            Some(Instant::now() - RECEIPT_RECHECK - Duration::from_secs(1));
        app.flush_receipt_check(&requests).unwrap();
        let Request::CheckSend {
            text: checked_text,
            key: checked_key,
        } = received.try_recv().unwrap()
        else {
            panic!("missing receipt check");
        };
        assert_eq!(checked_text, "uncertain message");
        assert_eq!(checked_key, key);
        assert!(app.receipt_check_inflight);
        app.flush_receipt_check(&requests).unwrap();
        assert!(received.try_recv().is_err());

        app.receive(Update::SendUnconfirmed(Failure::operational(
            "connection_failed",
            0,
            "Check connectivity.",
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Retry(_)));
        assert_eq!(app.draft.0.lines(), ["second draft"]);
        app.last_receipt_check =
            Some(Instant::now() - RECEIPT_RECHECK - Duration::from_secs(1));
        app.flush_receipt_check(&requests).unwrap();
        assert!(matches!(
            received.try_recv().unwrap(),
            Request::CheckSend { .. }
        ));

        app.receive(Update::Sent(synthetic_snapshot(
            conversation,
            Some(synthetic_run(Uuid::new_v4(), "pending", None)),
            vec![synthetic_message(key, "user", "uncertain message")],
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Ready));
        assert_eq!(app.draft.0.lines(), ["second draft"]);
        assert_eq!(
            app.snapshot
                .as_ref()
                .unwrap()
                .messages
                .iter()
                .filter(|message| message.id == key)
                .count(),
            1
        );
        assert!(received.try_recv().is_err());
    }

    #[test]
    fn confirmed_missing_send_waits_for_f6_and_replays_the_same_key() {
        let conversation = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(conversation, None, vec![])),
            ..App::default()
        };
        app.insert("not saved yet");
        app.submit(&requests).unwrap();
        let Request::Send { key, .. } = received.try_recv().unwrap() else {
            panic!("missing initial send");
        };
        app.insert("next draft");
        app.receive(Update::SendNotSaved(Failure::operational(
            "message_not_saved",
            404,
            "Press F6 to retry the same message.",
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Retry(_)));
        assert_eq!(app.receipt, ReceiptState::Missing);
        assert_eq!(app.draft.0.lines(), ["next draft"]);
        assert!(!app.awaiting_receipt_recheck());
        app.last_receipt_check =
            Some(Instant::now() - RECEIPT_RECHECK - Duration::from_secs(1));
        app.flush_receipt_check(&requests).unwrap();
        assert!(received.try_recv().is_err());

        app.retry_or_swap(&requests).unwrap();
        let Request::Retry {
            text: retried,
            key: retry_key,
        } = received.try_recv().unwrap()
        else {
            panic!("missing verified retry");
        };
        assert_eq!(retried, "not saved yet");
        assert_eq!(retry_key, key);
        assert!(matches!(app.send, SendState::Sending(_)));
        assert_eq!(app.draft.0.lines(), ["next draft"]);
        assert!(app.notice.as_deref().unwrap().starts_with("Checking the send receipt"));

        app.receive(Update::Sent(synthetic_snapshot(
            conversation,
            Some(synthetic_run(Uuid::new_v4(), "pending", None)),
            vec![synthetic_message(key, "user", "not saved yet")],
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Ready));
        assert_eq!(app.draft.0.lines(), ["next draft"]);
        assert!(app.notice.is_none());
    }

    #[test]
    fn busy_during_retry_restores_both_drafts_for_manual_send() {
        let conversation = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(conversation, None, vec![])),
            ..App::default()
        };
        app.insert("original");
        app.submit(&requests).unwrap();
        let _ = received.try_recv().unwrap();
        app.insert("typed next");
        app.receive(Update::SendFailed(Failure::operational(
            "connection_lost",
            0,
            "Retry.",
        )))
        .unwrap();
        app.retry_or_swap(&requests).unwrap();
        assert!(matches!(received.try_recv().unwrap(), Request::Retry { .. }));
        app.receive(Update::SendFailed(Failure::operational(
            "conversation_busy",
            409,
            "Wait for the current reply.",
        )))
        .unwrap();
        assert_eq!(app.draft.0.lines(), ["original"]);
        assert!(
            app.deferred_draft
                .as_ref()
                .is_some_and(|draft| draft.0.lines() == ["typed next"])
        );
        assert_eq!(app.busy, BusyKind::Remote);
        assert!(app.notice.is_none());
    }

    #[test]
    fn waiting_for_approval_survives_interrupted_polling_and_sends_after_recovery() {
        let conversation = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let waiting = synthetic_run(Uuid::new_v4(), "awaiting_approval", None);
        let mut app = App {
            snapshot: Some(synthetic_snapshot(
                conversation,
                Some(waiting),
                vec![],
            )),
            ..App::default()
        };
        app.insert("next draft");
        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["next draft"]);

        app.receive(Update::PollFailed(
            Failure::operational("connection_failed", 0, "Retry."),
            true,
        ))
        .unwrap();
        assert_eq!(app.poll, PollState::Reconnecting);
        app.submit(&requests).unwrap();
        assert!(
            app.notice
                .as_deref()
                .unwrap()
                .starts_with("Reconnecting to the reply status.")
        );
        app.receive(Update::PollFailed(
            Failure::operational("connection_failed", 0, "Retry."),
            false,
        ))
        .unwrap();
        assert_eq!(app.poll, PollState::Interrupted);
        assert!(
            app.notice
                .as_deref()
                .unwrap()
                .starts_with("Reply status interrupted.")
        );
        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["next draft"]);

        app.receive(Update::Refreshed(synthetic_snapshot(
            conversation,
            Some(synthetic_run(Uuid::new_v4(), "awaiting_approval", None)),
            vec![],
        )))
        .unwrap();
        assert_eq!(app.poll, PollState::Live);
        assert!(app.notice.is_none());
        app.receive(Update::Run(synthetic_run(
            Uuid::new_v4(),
            "complete",
            None,
        )))
        .unwrap();
        assert_eq!(app.draft.0.lines(), ["next draft"]);
        app.submit(&requests).unwrap();
        let Request::Send { text, .. } = received.try_recv().unwrap() else {
            panic!("missing post-recovery send");
        };
        assert_eq!(text, "next draft");
        assert!(app.draft.is_empty());
    }

    #[test]
    fn stop_preserves_the_next_draft_and_resumes_after_cancellation() {
        let conversation = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(
                conversation,
                Some(synthetic_run(run_id, "running", None)),
                vec![],
            )),
            ..App::default()
        };
        app.insert("after stop");
        app.stop_run(&requests).unwrap();
        let Request::Cancel(cancelled_id) = received.try_recv().unwrap() else {
            panic!("missing cancel request");
        };
        assert_eq!(cancelled_id, run_id);
        assert!(app.controls.busy);
        assert_eq!(app.draft.0.lines(), ["after stop"]);

        app.receive(Update::CommandDone(synthetic_snapshot(
            conversation,
            Some(synthetic_run(run_id, "cancelled", None)),
            vec![],
        )))
        .unwrap();
        assert!(!app.controls.busy);
        assert!(!app.active_run());
        assert_eq!(app.draft.0.lines(), ["after stop"]);
        app.submit(&requests).unwrap();
        let Request::Send { text, .. } = received.try_recv().unwrap() else {
            panic!("missing send after cancel");
        };
        assert_eq!(text, "after stop");
        assert!(app.draft.is_empty());
    }

    #[test]
    fn unconfirmed_stop_keeps_the_draft_until_the_run_reconciles() {
        let conversation = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(
                conversation,
                Some(synthetic_run(run_id, "running", None)),
                vec![],
            )),
            ..App::default()
        };
        app.insert("keep me");
        app.stop_run(&requests).unwrap();
        assert!(matches!(received.try_recv().unwrap(), Request::Cancel(_)));
        app.receive(Update::CommandFailed(Failure::operational(
            "connection_failed",
            0,
            "Retry.",
        )))
        .unwrap();
        assert!(
            app.notice
                .as_deref()
                .unwrap()
                .starts_with("Could not confirm the action.")
        );
        assert!(app.active_run());
        assert_eq!(app.draft.0.lines(), ["keep me"]);
        app.submit(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert_eq!(app.draft.0.lines(), ["keep me"]);

        app.receive(Update::Run(synthetic_run(run_id, "cancelled", None)))
            .unwrap();
        assert!(!app.active_run());
        assert_eq!(app.draft.0.lines(), ["keep me"]);
        app.submit(&requests).unwrap();
        let Request::Send { text, .. } = received.try_recv().unwrap() else {
            panic!("missing send after reconciled cancel");
        };
        assert_eq!(text, "keep me");
    }

    #[test]
    fn f6_waits_while_a_receipt_check_is_in_flight() {
        let conversation = Uuid::new_v4();
        let (requests, received) = mpsc::channel();
        let mut app = App {
            snapshot: Some(synthetic_snapshot(conversation, None, vec![])),
            ..App::default()
        };
        app.insert("uncertain");
        app.submit(&requests).unwrap();
        let Request::Send { key, .. } = received.try_recv().unwrap() else {
            panic!("missing send");
        };
        app.insert("second draft");
        app.receive(Update::SendUnconfirmed(Failure::operational(
            "connection_failed",
            0,
            "Check connectivity.",
        )))
        .unwrap();
        app.last_receipt_check =
            Some(Instant::now() - RECEIPT_RECHECK - Duration::from_secs(1));
        app.flush_receipt_check(&requests).unwrap();
        assert!(matches!(
            received.try_recv().unwrap(),
            Request::CheckSend { .. }
        ));
        app.retry_or_swap(&requests).unwrap();
        assert!(received.try_recv().is_err());
        assert!(
            app.notice
                .as_deref()
                .unwrap()
                .starts_with("Checking the saved message")
        );
        assert_eq!(app.draft.0.lines(), ["second draft"]);
        app.receive(Update::Sent(synthetic_snapshot(
            conversation,
            Some(synthetic_run(Uuid::new_v4(), "pending", None)),
            vec![synthetic_message(key, "user", "uncertain")],
        )))
        .unwrap();
        assert!(matches!(app.send, SendState::Ready));
        assert_eq!(app.draft.0.lines(), ["second draft"]);
    }
}
