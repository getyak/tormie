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
use ratatui::style::{Color, Style};
use ratatui::widgets::Block;
use ratatui_textarea::{TextArea, WrapMode};
use uuid::Uuid;

use crate::{api::Connection, error::Failure};

use self::service::{Request, Run, Snapshot, Update};

const MAX_DRAFT_BYTES: usize = 64 * 1024;

#[derive(Args)]
pub(crate) struct ChatArgs {
    /// Resume an existing conversation by its ID.
    #[arg(long, conflicts_with = "new")]
    conversation_id: Option<Uuid>,
    /// Start a new conversation when you send the first message.
    #[arg(long)]
    new: bool,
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
        thread::Builder::new()
            .name("tormie-chat-service".into())
            .spawn(move || service::serve(connection, self, receive_requests, send_updates))
            .map_err(terminal_failure)?;
        let input = TerminalInput::start()?;
        App::default().run(&mut terminal, requests, updates, &input.events)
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
    snapshot: Option<Snapshot>,
    draft: Draft,
    deferred_draft: Option<Draft>,
    transcript: view::Transcript,
    waiting_since: Option<Instant>,
    send: SendState,
    notice: Option<String>,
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

struct Submission {
    key: Uuid,
    text: String,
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
            self.update_waiting();
            terminal
                .draw(|frame| self.render(frame))
                .map_err(terminal_failure)?;
            let idle = crossbeam_channel::never();
            let pulse = if self.waiting_since.is_some() {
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
                        self.insert(&text);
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
                self.snapshot = Some(snapshot);
                self.transcript.invalidate_history();
                self.read_busy = false;
            }
            Update::Run(run) => {
                if let Some(snapshot) = &mut self.snapshot {
                    snapshot.run = Some(run);
                }
                self.transcript.invalidate_tail();
            }
            Update::Sent(snapshot) => {
                self.receive(Update::State(snapshot))?;
                self.send = SendState::Ready;
                self.transcript.invalidate_tail();
                self.notice = None;
            }
            Update::SendFailed(error) => {
                if let SendState::Sending(submission) = std::mem::take(&mut self.send) {
                    if error.retryable {
                        self.send = SendState::Retry(submission);
                    } else {
                        let next = std::mem::take(&mut self.draft);
                        self.deferred_draft = (!next.is_empty()).then_some(next);
                        self.draft.0.insert_str(submission.text);
                    }
                }
                self.transcript.invalidate_tail();
                self.notice = Some(if error.retryable {
                    format!(
                        "Could not confirm the send. F6 retries the same message. ({})",
                        error.code
                    )
                } else if self.deferred_draft.is_some() {
                    format!("{} Next draft held. F6 swaps drafts.", error_notice(&error))
                } else {
                    error_notice(&error)
                });
            }
            Update::ReadFailed(error) => {
                if error.http_status == 401 {
                    return Err(error);
                }
                self.notice = Some(format!("{} Press F5 to refresh.", error_notice(&error)));
                self.read_busy = false;
            }
            Update::OpenFailed(error) => return Err(error),
        }
        Ok(())
    }

    fn key(&mut self, key: KeyEvent, requests: &Sender<Request>) -> Result<bool, Failure> {
        let control = key.modifiers.contains(KeyModifiers::CONTROL);
        if control && matches!(key.code, KeyCode::Char('c' | 'd')) {
            return Ok(true);
        }
        match key.code {
            KeyCode::F(5) => {
                if key.kind == KeyEventKind::Press && self.snapshot.is_some() && !self.read_busy {
                    self.enqueue_read(Request::Refresh, requests)?;
                }
            }
            KeyCode::F(6) => {
                if key.kind == KeyEventKind::Press {
                    self.retry_or_swap(requests)?;
                }
            }
            KeyCode::PageUp => {
                if self.visible_top == 0
                    && self.snapshot.as_ref().is_some_and(|state| state.older)
                    && !self.read_busy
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
                    self.submit(requests)?;
                }
            }
            KeyCode::Char('j') if control => self.insert("\n"),
            KeyCode::Char('z') if control => {
                self.draft.0.undo();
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
                if self.draft.0.input(key) && self.draft.len() > MAX_DRAFT_BYTES {
                    self.draft.0.undo();
                    self.notice = Some("The draft exceeds the 64 KiB message limit.".into());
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

    fn submit(&mut self, requests: &Sender<Request>) -> Result<(), Failure> {
        if self.snapshot.is_none() || !matches!(self.send, SendState::Ready) || self.active_run() {
            return Ok(());
        }
        let text = self.draft.0.lines().join("\n");
        if text.trim().is_empty() {
            return Ok(());
        }
        self.enqueue_send(
            Submission {
                key: Uuid::new_v4(),
                text,
            },
            requests,
        )?;
        self.draft = self.deferred_draft.take().unwrap_or_default();
        Ok(())
    }

    fn retry_or_swap(&mut self, requests: &Sender<Request>) -> Result<(), Failure> {
        if matches!(self.send, SendState::Retry(_)) && !self.active_run() {
            if let SendState::Retry(submission) = std::mem::take(&mut self.send) {
                self.enqueue_send(submission, requests)?;
            }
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
        self.draft.0.insert_str(text);
    }
}

struct Draft(TextArea<'static>);

impl Default for Draft {
    fn default() -> Self {
        let mut editor = TextArea::default();
        editor.set_block(
            Block::bordered()
                .title(" Message ")
                .border_style(Style::default().fg(Color::Cyan)),
        );
        editor.set_cursor_line_style(Style::default());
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
        let Request::Send {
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
            error: None,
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
}
