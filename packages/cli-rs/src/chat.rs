mod service;
mod view;

use std::io::{self, IsTerminal};
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::thread;
use std::time::Duration;

use clap::Args;
use crossterm::cursor::Show;
use crossterm::event::{
    self, DisableBracketedPaste, EnableBracketedPaste, Event, KeyCode, KeyEvent, KeyEventKind,
    KeyModifiers,
};
use crossterm::execute;
use crossterm::terminal::LeaveAlternateScreen;
use ratatui::DefaultTerminal;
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
        let (send_updates, updates) = mpsc::channel();
        let _restore = RestoreTerminal;
        let mut terminal = ratatui::try_init().map_err(terminal_failure)?;
        execute!(io::stdout(), EnableBracketedPaste).map_err(terminal_failure)?;
        thread::Builder::new()
            .name("tormie-chat-service".into())
            .spawn(move || service::serve(connection, self, receive_requests, send_updates))
            .map_err(terminal_failure)?;
        App::default().run(&mut terminal, requests, updates)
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

#[derive(Default)]
struct App {
    snapshot: Option<Snapshot>,
    draft: Draft,
    send: SendState,
    notice: Option<String>,
    read_busy: bool,
    scroll: Option<u16>,
    visible_top: u16,
    end_top: u16,
    page_size: u16,
}

#[derive(Default)]
enum SendState {
    #[default]
    Ready,
    Sending(Uuid),
    Retry(Uuid),
}

impl App {
    fn run(
        &mut self,
        terminal: &mut DefaultTerminal,
        requests: Sender<Request>,
        updates: Receiver<Update>,
    ) -> Result<(), Failure> {
        let mut redraw = true;
        loop {
            loop {
                match updates.try_recv() {
                    Ok(update) => {
                        self.receive(update)?;
                        redraw = true;
                    }
                    Err(TryRecvError::Empty) => break,
                    Err(TryRecvError::Disconnected) => return Err(service_closed()),
                }
            }
            if redraw {
                terminal
                    .draw(|frame| self.render(frame))
                    .map_err(terminal_failure)?;
                redraw = false;
            }
            if !event::poll(Duration::from_millis(100)).map_err(terminal_failure)? {
                continue;
            }
            match event::read().map_err(terminal_failure)? {
                Event::Key(key) if key.kind != KeyEventKind::Release => {
                    if self.key(key, &requests)? {
                        return Ok(());
                    }
                }
                Event::Paste(text) if matches!(self.send, SendState::Ready) => {
                    let text: String = text
                        .replace("\r\n", "\n")
                        .replace('\r', "\n")
                        .chars()
                        .filter(|character| {
                            matches!(character, '\n' | '\t') || !character.is_control()
                        })
                        .collect();
                    self.insert(&text);
                }
                _ => {}
            }
            redraw = true;
        }
    }

    fn receive(&mut self, update: Update) -> Result<(), Failure> {
        match update {
            Update::State(snapshot) => {
                self.snapshot = Some(snapshot);
                self.read_busy = false;
            }
            Update::Sent => {
                self.draft = Draft::default();
                self.send = SendState::Ready;
                self.scroll = None;
                self.notice = None;
            }
            Update::SendFailed(error) => {
                if let SendState::Sending(key) = self.send {
                    self.send = if error.retryable {
                        SendState::Retry(key)
                    } else {
                        SendState::Ready
                    };
                }
                self.notice = Some(if error.retryable {
                    format!(
                        "Could not confirm the send. Enter retries the same message. ({})",
                        error.code
                    )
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
            KeyCode::F(5) if self.snapshot.is_some() && !self.read_busy => {
                self.enqueue_read(Request::Refresh, requests)?;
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
            KeyCode::Enter if key.modifiers.is_empty() && key.kind == KeyEventKind::Press => {
                self.submit(requests)?;
            }
            _ if matches!(self.send, SendState::Ready) => match key.code {
                KeyCode::Char('j') if control => self.insert("\n"),
                KeyCode::Enter
                    if key
                        .modifiers
                        .intersects(KeyModifiers::SHIFT | KeyModifiers::ALT) =>
                {
                    self.insert("\n");
                }
                KeyCode::Char(character)
                    if !key.modifiers.intersects(
                        KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER,
                    ) && !character.is_control() =>
                {
                    self.insert(character.encode_utf8(&mut [0; 4]));
                }
                KeyCode::Backspace => self.draft.backspace(),
                KeyCode::Delete => self.draft.delete(),
                KeyCode::Left => self.draft.cursor = self.draft.previous(),
                KeyCode::Right => self.draft.cursor = self.draft.next(),
                KeyCode::Home => {
                    self.draft.cursor = self.draft.text[..self.draft.cursor]
                        .rfind('\n')
                        .map_or(0, |index| index + 1);
                }
                KeyCode::End => {
                    self.draft.cursor += self.draft.text[self.draft.cursor..]
                        .find('\n')
                        .unwrap_or(self.draft.text.len() - self.draft.cursor);
                }
                _ => {}
            },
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
        if self.snapshot.is_none() || self.draft.text.trim().is_empty() {
            return Ok(());
        }
        if self
            .snapshot
            .as_ref()
            .and_then(|state| state.run.as_ref())
            .is_some_and(Run::active)
        {
            return Ok(());
        }
        let key = match self.send {
            SendState::Ready => Uuid::new_v4(),
            SendState::Retry(key) => key,
            SendState::Sending(_) => return Ok(()),
        };
        requests
            .send(Request::Send {
                text: self.draft.text.clone(),
                key,
            })
            .map_err(|_| service_closed())?;
        self.send = SendState::Sending(key);
        self.notice = None;
        Ok(())
    }

    fn insert(&mut self, text: &str) {
        if self.draft.text.len() + text.len() > MAX_DRAFT_BYTES {
            self.notice = Some("The draft exceeds the 64 KiB message limit.".into());
            return;
        }
        self.draft.text.insert_str(self.draft.cursor, text);
        self.draft.cursor += text.len();
    }
}

#[derive(Default)]
struct Draft {
    text: String,
    cursor: usize,
}

impl Draft {
    fn previous(&self) -> usize {
        self.text[..self.cursor]
            .char_indices()
            .next_back()
            .map_or(0, |(index, _)| index)
    }

    fn next(&self) -> usize {
        self.cursor
            + self.text[self.cursor..]
                .chars()
                .next()
                .map_or(0, char::len_utf8)
    }

    fn backspace(&mut self) {
        let start = self.previous();
        self.text.replace_range(start..self.cursor, "");
        self.cursor = start;
    }

    fn delete(&mut self) {
        self.text.replace_range(self.cursor..self.next(), "");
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
        app.submit(&requests).unwrap();
        let Request::Send {
            text: retried,
            key: retry_key,
        } = received.try_recv().unwrap()
        else {
            panic!("missing retry")
        };
        assert_eq!(retried, text);
        assert_eq!(retry_key, key);
        app.receive(Update::Sent).unwrap();
        assert!(app.draft.text.is_empty());
    }

    #[test]
    fn a_local_draft_is_not_sent_while_the_agent_is_replying() {
        let (requests, received) = mpsc::channel();
        let run = Run {
            id: Uuid::new_v4(),
            status: "running".into(),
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
        assert_eq!(app.draft.text, "draft for the next turn");
    }

    #[test]
    fn unicode_editing_and_display_keep_terminal_commands_inert() {
        let mut app = App::default();
        app.insert("你好🙂");
        app.draft.cursor = app.draft.previous();
        app.draft.backspace();
        assert_eq!(app.draft.text, "你🙂");
        assert_eq!(
            view::clean_text("a\x1b]52;clipboard\u{7}\n b"),
            "a]52;clipboard\n b"
        );
    }
}
