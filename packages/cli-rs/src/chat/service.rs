use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use uuid::Uuid;

use crate::api::{Api, Connection};
use crate::error::Failure;
use crate::operations::{create_conversation, message_page, read_run, send_agent_message};

use super::ChatArgs;

const PAGE_SIZE: u8 = 60;
const MAX_MESSAGES: usize = 240;
const POLL_INTERVAL: Duration = Duration::from_secs(1);

pub(super) enum Request {
    Send { text: String, key: Uuid },
    Refresh,
    Older,
}

pub(super) enum Update {
    State(Snapshot),
    Sent,
    SendFailed(Failure),
    ReadFailed(Failure),
    OpenFailed(Failure),
}

#[derive(Clone, Debug, Default)]
pub(super) struct Snapshot {
    pub account: Option<String>,
    pub conversation: Option<Conversation>,
    pub messages: Vec<Message>,
    pub run: Option<Run>,
    pub older: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub(super) struct Conversation {
    pub id: Uuid,
    pub title: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub(super) struct Message {
    pub id: Uuid,
    pub created_at: Option<String>,
    pub role: String,
    pub text: Option<String>,
    pub agent_name: Option<String>,
    pub citation_sources: Option<Vec<Value>>,
    pub sources: Option<Vec<Value>>,
    pub history_sources: Option<Vec<Value>>,
    pub memory_sources: Option<Vec<Value>>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub(super) struct Run {
    pub id: Uuid,
    pub status: String,
    #[serde(default)]
    pub partial_text: String,
    pub error: Option<Value>,
}

impl Run {
    pub fn active(&self) -> bool {
        matches!(
            self.status.as_str(),
            "pending" | "running" | "awaiting_approval" | "waiting_for_agent"
        )
    }
}

#[derive(Deserialize)]
struct ConversationResponse {
    conversation: Conversation,
}

#[derive(Deserialize)]
struct MessagePage {
    conversation: Option<Conversation>,
    messages: Vec<Message>,
    next_cursor: Option<String>,
    #[serde(default)]
    runs: Vec<Run>,
}

#[derive(Deserialize)]
struct SendResponse {
    message: Message,
    run: Run,
}

#[derive(Deserialize)]
struct RunResponse {
    run: Run,
}

struct ChatService {
    api: Api,
    state: Snapshot,
    next_cursor: Option<String>,
    new_key: Uuid,
    poll_paused: bool,
}

pub(super) fn serve(
    connection: Connection,
    args: ChatArgs,
    requests: Receiver<Request>,
    updates: Sender<Update>,
) {
    let mut chat = match ChatService::open(connection, args) {
        Ok(chat) => chat,
        Err(error) => {
            let _ = updates.send(Update::OpenFailed(error));
            return;
        }
    };
    if updates.send(Update::State(chat.state.clone())).is_err() {
        return;
    }

    let mut next_poll = Instant::now() + POLL_INTERVAL;
    loop {
        let request = if chat.polling() {
            requests.recv_timeout(next_poll.saturating_duration_since(Instant::now()))
        } else {
            requests.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        let result = match request {
            Ok(Request::Send { text, key }) => {
                let result = chat.send(text, key);
                next_poll = Instant::now() + POLL_INTERVAL;
                let update = match result {
                    Ok(()) => Update::Sent,
                    Err(error) => Update::SendFailed(error),
                };
                updates
                    .send(Update::State(chat.state.clone()))
                    .and_then(|()| updates.send(update))
            }
            Ok(Request::Refresh) => {
                chat.poll_paused = false;
                let result = chat.refresh(None).and_then(|()| chat.poll().map(|_| ()));
                next_poll = Instant::now() + POLL_INTERVAL;
                read_update(&chat, &updates, result)
            }
            Ok(Request::Older) => {
                let result = match chat.next_cursor.clone() {
                    Some(cursor) => chat.refresh(Some(&cursor)),
                    None => Ok(()),
                };
                read_update(&chat, &updates, result)
            }
            Err(RecvTimeoutError::Timeout) => {
                let result = chat.poll();
                next_poll = Instant::now() + POLL_INTERVAL;
                match result {
                    Ok(false) => Ok(()),
                    result => read_update(&chat, &updates, result.map(|_| ())),
                }
            }
            Err(RecvTimeoutError::Disconnected) => return,
        };
        if result.is_err() {
            return;
        }
    }
}

fn read_update(
    chat: &ChatService,
    updates: &Sender<Update>,
    result: Result<(), Failure>,
) -> Result<(), std::sync::mpsc::SendError<Update>> {
    updates.send(Update::State(chat.state.clone()))?;
    if let Err(error) = result {
        updates.send(Update::ReadFailed(error))?;
    }
    Ok(())
}

impl ChatService {
    fn open(connection: Connection, args: ChatArgs) -> Result<Self, Failure> {
        let api = connection.connect_for_chat()?;
        let missing: Vec<_> = crate::mac_account::CHAT_SCOPES
            .iter()
            .copied()
            .filter(|scope| !api.has_scope(scope))
            .collect();
        if !missing.is_empty() {
            let mut error = Failure::operational(
                "scope_denied",
                403,
                if cfg!(target_os = "macos") {
                    "Run tormie auth connect --access chat with the same signed-in Mac app account, or supply an approved chat token. Explicit TORMIE_TOKEN takes priority."
                } else {
                    "Supply an approved token that can read and write messages and run Tormie Agent."
                },
            );
            error.message = format!(
                "Tormie chat is missing permission for {}.",
                missing.join(", ")
            );
            return Err(error);
        }
        let conversation = if let Some(id) = args.conversation_id {
            Some(Conversation { id, title: None })
        } else if args.new {
            None
        } else {
            Some(decode::<ConversationResponse>(api.get("/conversation", &[])?)?.conversation)
        };
        let account = api.session()["user"]["email"].as_str().map(str::to_owned);
        let mut chat = Self {
            api,
            state: Snapshot {
                account,
                conversation,
                ..Snapshot::default()
            },
            next_cursor: None,
            new_key: Uuid::new_v4(),
            poll_paused: false,
        };
        chat.refresh(None)?;
        Ok(chat)
    }

    fn polling(&self) -> bool {
        !self.poll_paused && self.state.run.as_ref().is_some_and(Run::active)
    }

    fn send(&mut self, text: String, key: Uuid) -> Result<(), Failure> {
        if self.state.run.as_ref().is_some_and(Run::active) {
            return Err(Failure::operational(
                "run_in_progress",
                409,
                "Wait for the current reply or refresh its status.",
            ));
        }
        if self.state.conversation.is_none() {
            let result = create_conversation(&self.api, None, &self.new_key.to_string())?;
            self.state.conversation = Some(decode::<ConversationResponse>(result)?.conversation);
        }
        let id = self
            .state
            .conversation
            .as_ref()
            .map(|conversation| conversation.id);
        let response = send_agent_message(&self.api, text, id, &key.to_string())?;
        let sent: SendResponse = decode(response)?;
        merge_messages(&mut self.state.messages, vec![sent.message], false);
        let active = sent.run.active();
        self.state.run = Some(sent.run);
        self.poll_paused = false;
        if !active {
            // The send was already acknowledged. A later read must never turn it into a resend.
            let _ = self.refresh(None);
        }
        Ok(())
    }

    fn refresh(&mut self, cursor: Option<&str>) -> Result<(), Failure> {
        let Some(conversation) = self.state.conversation.as_ref() else {
            return Ok(());
        };
        let page: MessagePage =
            decode(message_page(&self.api, conversation.id, PAGE_SIZE, cursor)?)?;
        if let Some(title) = page.conversation {
            self.state.conversation = Some(title);
        }
        let older = cursor.is_some();
        if older || self.state.messages.len() <= PAGE_SIZE as usize {
            self.next_cursor = page.next_cursor;
        }
        merge_messages(&mut self.state.messages, page.messages, older);
        self.state.older = self.next_cursor.is_some() && self.state.messages.len() < MAX_MESSAGES;
        if !older && !self.state.run.as_ref().is_some_and(Run::active) {
            self.state.run = page
                .runs
                .into_iter()
                .find(Run::active)
                .or(self.state.run.take());
        }
        Ok(())
    }

    fn poll(&mut self) -> Result<bool, Failure> {
        let Some(previous) = self.state.run.as_ref().filter(|run| run.active()) else {
            return Ok(false);
        };
        let result = read_run(&self.api, previous.id).and_then(decode::<RunResponse>);
        let run = match result {
            Ok(result) => result.run,
            Err(error) => {
                self.poll_paused = true;
                return Err(error);
            }
        };
        let finished = !run.active();
        let changed = previous != &run;
        self.state.run = Some(run);
        if finished {
            self.refresh(None)?;
        }
        Ok(changed)
    }
}

fn merge_messages(current: &mut Vec<Message>, page: Vec<Message>, older: bool) {
    let mut additions = Vec::new();
    for message in page {
        if let Some(existing) = current
            .iter_mut()
            .find(|existing| existing.id == message.id)
        {
            *existing = message;
        } else {
            additions.push(message);
        }
    }
    if older {
        current.splice(0..0, additions);
    } else {
        current.extend(additions);
    }
    if current.iter().all(|message| message.created_at.is_some()) {
        current
            .sort_by(|left, right| (&left.created_at, left.id).cmp(&(&right.created_at, right.id)));
    }
    if current.len() > MAX_MESSAGES {
        current.drain(..current.len() - MAX_MESSAGES);
    }
}

fn decode<T: DeserializeOwned>(value: Value) -> Result<T, Failure> {
    serde_json::from_value(value).map_err(|_| {
        Failure::operational(
            "invalid_response",
            0,
            "Refresh the conversation to check the saved state.",
        )
    })
}
