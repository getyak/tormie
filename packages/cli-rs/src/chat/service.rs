use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use crossbeam_channel::{SendError, Sender};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::api::{Api, Connection};
use crate::error::Failure;
use crate::operations::{create_conversation, message_page, read_run, send_agent_message};

use super::ChatArgs;

const PAGE_SIZE: u8 = 60;
const MAX_MESSAGES: usize = 240;
const FIRST_POLL: Duration = Duration::from_millis(160);
const LIVE_POLL: Duration = Duration::from_millis(250);
const IDLE_POLL: Duration = Duration::from_secs(1);
const BLOCKED_POLL: Duration = Duration::from_millis(1500);
const CONVERSATION_POLL: Duration = Duration::from_secs(4);
const CONVERSATION_POLL_MAX: Duration = Duration::from_secs(32);
const CONVERSATION_POLL_TIMEOUT: Duration = Duration::from_secs(2);

pub(super) enum Request {
    Send { text: String, key: Uuid },
    Refresh,
    Older,
    List,
    Switch(Target),
    Rename(String),
    Cancel(Uuid),
    Answer(Uuid, Value),
}

pub(super) enum Target {
    Main,
    Saved(Uuid),
    Fresh(Option<String>),
}

pub(super) enum Update {
    State(Snapshot),
    Synced(Snapshot),
    SyncFailed(Failure),
    Sent(Snapshot),
    Run(Run),
    SendFailed(Failure),
    ReadFailed(Failure),
    PollFailed(Failure, bool),
    Listed(Vec<Conversation>),
    Switched(Snapshot),
    CommandDone(Snapshot),
    CommandFailed(Failure),
    OpenFailed(Failure),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Snapshot {
    pub account: Option<String>,
    pub conversation: Option<Conversation>,
    pub new_title: Option<String>,
    pub messages: Vec<Message>,
    pub run: Option<Run>,
    pub older: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub(super) struct Conversation {
    pub id: Uuid,
    pub title: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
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
    pub message_id: Option<Uuid>,
    pub agent_name: Option<String>,
    #[serde(default)]
    pub partial_text: String,
    pub question: Option<Batch>,
    #[serde(default)]
    pub todos: Vec<Todo>,
    #[serde(default)]
    pub metrics: Value,
    pub error: Option<Value>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub(super) struct Todo {
    pub status: String,
    pub content: String,
}
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub(super) struct Batch {
    pub id: Uuid,
    pub questions: Vec<Question>,
}
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub(super) struct Question {
    pub id: String,
    pub question: String,
    pub options: Vec<String>,
    pub multiple: bool,
}

impl Batch {
    pub fn answer(&self, text: &str) -> Option<Value> {
        if text.is_empty() {
            return Some(json!({"id":self.id,"skip":true}));
        }
        let parts: Vec<_> = text.split('|').map(str::trim).collect();
        if parts.len() != self.questions.len() {
            return None;
        }
        let mut answers = Vec::new();
        for (q, part) in self.questions.iter().zip(parts) {
            let mut selected = Vec::new();
            if let Some(indices) = part.strip_prefix('#') {
                for number in indices.split(',') {
                    let label = q
                        .options
                        .get(number.trim().parse::<usize>().ok()?.checked_sub(1)?)?;
                    if selected.contains(&label) || (!q.multiple && !selected.is_empty()) {
                        return None;
                    }
                    selected.push(label);
                }
                answers.push(json!({"id":q.id,"selected":selected}));
            } else {
                if part.is_empty() || part.encode_utf16().count() > 2000 {
                    return None;
                }
                answers.push(json!({"id":q.id,"selected":[],"custom":part}));
            }
        }
        Some(json!({"id":self.id,"answers":answers}))
    }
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
struct Directory {
    conversations: Vec<Conversation>,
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
    latest_paged_message: Option<Uuid>,
    new_key: Uuid,
    poll_paused: bool,
    poll_failures: u8,
    tool_mode: Option<(&'static str, bool)>,
    message_only: bool,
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

    let mut interval = chat.initial_poll_interval();
    let mut next_poll = Instant::now() + interval;
    loop {
        let request = if chat.polling() {
            requests.recv_timeout(next_poll.saturating_duration_since(Instant::now()))
        } else {
            requests.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        let result = match request {
            Ok(Request::Send { text, key }) => {
                let result = chat.send(text, key);
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                match result {
                    Ok(()) => updates
                        .send(Update::Sent(chat.state.clone()))
                        .and_then(|()| reconcile_finished(&mut chat, &updates)),
                    Err(error) => updates
                        .send(Update::State(chat.state.clone()))
                        .and_then(|()| updates.send(Update::SendFailed(error))),
                }
            }
            Ok(Request::Refresh) => {
                chat.poll_paused = false;
                chat.poll_failures = 0;
                let result = chat.refresh(None, None);
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                read_update(&chat, &updates, result)
            }
            Ok(Request::Older) => {
                let result = match chat.next_cursor.clone() {
                    Some(cursor) => chat.refresh(Some(&cursor), None),
                    None => Ok(()),
                };
                read_update(&chat, &updates, result)
            }
            Ok(Request::List) => command_update(&updates, chat.list().map(Update::Listed)),
            Ok(Request::Switch(target)) => {
                let result = chat
                    .switch(target)
                    .map(|()| Update::Switched(chat.state.clone()));
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                command_update(&updates, result)
            }
            Ok(Request::Rename(title)) => {
                let result = chat
                    .rename(title)
                    .map(|()| Update::CommandDone(chat.state.clone()));
                command_update(&updates, result)
            }
            Ok(Request::Answer(id, body)) => {
                let result = chat
                    .api
                    .post(&format!("/runs/{id}/answer"), &body, None)
                    .map(|_| {
                        if let Some(run) = chat.state.run.as_mut().filter(|r| r.id == id) {
                            run.question = None;
                        }
                        Update::CommandDone(chat.state.clone())
                    });
                next_poll = Instant::now();
                command_update(&updates, result)
            }
            Ok(Request::Cancel(id)) => match chat.cancel(id) {
                Ok(()) => updates
                    .send(Update::CommandDone(chat.state.clone()))
                    .and_then(|()| reconcile_finished(&mut chat, &updates)),
                Err(error) => updates.send(Update::CommandFailed(error)),
            },
            Err(RecvTimeoutError::Timeout) if chat.has_active_run() => match chat.poll() {
                Ok(changed) => {
                    let run = chat.state.run.as_ref().expect("polling requires a run");
                    let result = if changed {
                        updates
                            .send(Update::Run(run.clone()))
                            .and_then(|()| reconcile_finished(&mut chat, &updates))
                    } else {
                        Ok(())
                    };
                    interval = chat
                        .state
                        .run
                        .as_ref()
                        .filter(|run| run.active())
                        .map_or(CONVERSATION_POLL, |run| {
                            poll_interval(run, changed, interval)
                        });
                    next_poll = Instant::now() + interval;
                    result
                }
                Err(error) => {
                    interval = (interval * 2).clamp(IDLE_POLL, Duration::from_secs(8));
                    next_poll = Instant::now() + interval;
                    updates.send(Update::PollFailed(error, !chat.poll_paused))
                }
            },
            Err(RecvTimeoutError::Timeout) => {
                let result = match chat.sync_conversation() {
                    Ok(changed) => {
                        interval = chat.initial_poll_interval();
                        if changed {
                            updates.send(Update::Synced(chat.state.clone()))
                        } else {
                            Ok(())
                        }
                    }
                    Err(error) if error.retryable => {
                        interval = (interval * 2).min(CONVERSATION_POLL_MAX);
                        Ok(())
                    }
                    Err(error) => {
                        chat.poll_paused = true;
                        updates.send(Update::SyncFailed(error))
                    }
                };
                next_poll = Instant::now() + interval;
                result
            }
            Err(RecvTimeoutError::Disconnected) => return,
        };
        if result.is_err() {
            return;
        }
    }
}

fn command_update(
    updates: &Sender<Update>,
    result: Result<Update, Failure>,
) -> Result<(), SendError<Update>> {
    updates.send(result.unwrap_or_else(Update::CommandFailed))
}

fn poll_interval(run: &Run, changed: bool, last: Duration) -> Duration {
    if matches!(
        run.status.as_str(),
        "awaiting_approval" | "waiting_for_agent"
    ) {
        BLOCKED_POLL
    } else if changed {
        LIVE_POLL
    } else {
        (last * 2).clamp(LIVE_POLL, IDLE_POLL)
    }
}

fn reconcile_finished(
    chat: &mut ChatService,
    updates: &Sender<Update>,
) -> Result<(), SendError<Update>> {
    if chat.state.run.as_ref().is_some_and(|run| !run.active()) {
        // The run or send receipt is visible while the saved message and its sources load.
        let result = chat.refresh(None, None);
        read_update(chat, updates, result)?;
    }
    Ok(())
}

fn read_update(
    chat: &ChatService,
    updates: &Sender<Update>,
    result: Result<(), Failure>,
) -> Result<(), SendError<Update>> {
    match result {
        Ok(()) => updates.send(Update::State(chat.state.clone())),
        Err(error) => updates.send(Update::ReadFailed(error)),
    }
}

impl ChatService {
    fn open(connection: Connection, args: ChatArgs) -> Result<Self, Failure> {
        let api = connection.connect_for_chat()?;
        let interactive = api.uses_interactive_session();
        let missing: Vec<String> = crate::mac_account::CHAT_SCOPES
            .iter()
            .copied()
            .filter(|scope| api.check_scope(scope).is_err())
            .map(str::to_owned)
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
            )
            .scopes(missing.clone(), api.granted_scopes());
            error.message = format!(
                "Tormie chat is missing permission for {}.",
                missing.join(", ")
            );
            return Err(error);
        }
        let tool_mode = if args.tools {
            let (capability, mode) = if interactive {
                ("chat_tools", "1")
            } else {
                api.check_scope("records:read")?;
                api.check_scope("space:read")?;
                ("terminal_read_tools", "read")
            };
            let config = api.get("/config", &[])?;
            if config["capabilities"][capability] != true {
                return Err(Failure::operational(
                    "terminal_tools_unavailable",
                    409,
                    "Use a service advertising chat tools, or open a plain chat.",
                ));
            }
            Some((
                mode,
                interactive && config["capabilities"]["dsh_interactions"] == true,
            ))
        } else {
            None
        };
        if args.message_only
            && api.get("/config", &[])?["capabilities"]["message_only_chat"] != true
        {
            let mut error = Failure::operational(
                "message_only_unavailable",
                409,
                "Use a service that supports message-only chat.",
            );
            error.message = "This service does not support message-only chat.".into();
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
            latest_paged_message: None,
            new_key: Uuid::new_v4(),
            poll_paused: false,
            poll_failures: 0,
            tool_mode,
            message_only: args.message_only,
        };
        chat.refresh(None, None)?;
        Ok(chat)
    }

    fn polling(&self) -> bool {
        !self.poll_paused && self.state.conversation.is_some()
    }

    fn has_active_run(&self) -> bool {
        self.state.run.as_ref().is_some_and(Run::active)
    }

    fn initial_poll_interval(&self) -> Duration {
        if self.has_active_run() {
            FIRST_POLL
        } else {
            CONVERSATION_POLL
        }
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
            let result = create_conversation(
                &self.api,
                self.state.new_title.as_deref(),
                &self.new_key.to_string(),
            )?;
            self.state.conversation = Some(decode::<ConversationResponse>(result)?.conversation);
        }
        let id = self
            .state
            .conversation
            .as_ref()
            .map(|conversation| conversation.id);
        let response = send_agent_message(
            &self.api,
            text,
            id,
            &key.to_string(),
            self.tool_mode,
            Some(key),
            self.message_only,
        )?;
        let sent: SendResponse = decode(response)?;
        merge_messages(&mut self.state.messages, vec![sent.message], false);
        self.state.run = Some(sent.run);
        self.poll_paused = false;
        self.poll_failures = 0;
        Ok(())
    }

    fn list(&self) -> Result<Vec<Conversation>, Failure> {
        let directory = if self.api.has_scope("records:read") {
            self.api
                .get("/conversations", &[("view", "workspace"), ("limit", "100")])
        } else {
            self.api.get("/conversations", &[])
        };
        let mut directory: Directory = decode(directory?)?;
        directory.conversations.truncate(100);
        Ok(directory.conversations)
    }

    fn switch(&mut self, target: Target) -> Result<(), Failure> {
        if self.message_only && !matches!(&target, Target::Main) {
            return Err(Failure::input(super::MESSAGE_ONLY_MAIN));
        }
        if self.state.run.as_ref().is_some_and(Run::active) {
            return Err(Failure::input(
                "Wait for this reply or use /stop before switching.",
            ));
        }
        let (conversation, new_title) = match target {
            Target::Main => (
                Some(
                    decode::<ConversationResponse>(self.api.get("/conversation", &[])?)?
                        .conversation,
                ),
                None,
            ),
            Target::Saved(id) => (Some(Conversation { id, title: None }), None),
            Target::Fresh(title) => (None, title),
        };
        // Load and authorize the target before replacing the current transcript.
        let page = conversation
            .as_ref()
            .map(|conversation| {
                message_page(&self.api, conversation.id, PAGE_SIZE, None, true, None)
                    .and_then(decode::<MessagePage>)
            })
            .transpose()?;
        self.state = Snapshot {
            account: self.state.account.clone(),
            conversation,
            new_title,
            ..Snapshot::default()
        };
        self.next_cursor = None;
        self.latest_paged_message = None;
        self.new_key = Uuid::new_v4();
        self.poll_paused = false;
        self.poll_failures = 0;
        if let Some(page) = page {
            self.apply_page(page, false);
        }
        Ok(())
    }

    fn rename(&mut self, title: String) -> Result<(), Failure> {
        if let Some(conversation) = &self.state.conversation {
            let response = self.api.patch(
                &format!("/conversations/{}", conversation.id),
                &json!({ "title": title }),
                &Uuid::new_v4().to_string(),
            )?;
            self.state.conversation = Some(decode::<ConversationResponse>(response)?.conversation);
        } else {
            self.state.new_title = Some(title);
        }
        Ok(())
    }

    fn cancel(&mut self, id: Uuid) -> Result<(), Failure> {
        if !self
            .state
            .run
            .as_ref()
            .is_some_and(|run| run.id == id && run.active())
        {
            return Err(Failure::input(
                "That run has already finished. No cancellation was sent.",
            ));
        }
        let response = self
            .api
            .post(&format!("/runs/{id}/cancel"), &json!({}), None)?;
        let run = decode::<RunResponse>(response)?.run;
        if run.id != id {
            return Err(Failure::input(
                "Tormie returned a different run. Use /refresh to check its status.",
            ));
        }
        self.state.run = Some(run);
        Ok(())
    }

    fn sync_conversation(&mut self) -> Result<bool, Failure> {
        let previous = self.state.clone();
        self.refresh(None, Some(CONVERSATION_POLL_TIMEOUT))?;
        Ok(self.state != previous)
    }

    fn refresh(&mut self, cursor: Option<&str>, timeout: Option<Duration>) -> Result<(), Failure> {
        let Some(conversation) = self.state.conversation.as_ref() else {
            return Ok(());
        };
        let page: MessagePage = decode(message_page(
            &self.api,
            conversation.id,
            PAGE_SIZE,
            cursor,
            true,
            timeout,
        )?)?;
        self.apply_page(page, cursor.is_some());
        Ok(())
    }

    fn apply_page(&mut self, page: MessagePage, older: bool) {
        if let Some(conversation) = page.conversation {
            self.state.conversation = Some(conversation);
        }
        if !older {
            // A local send receipt can already be in the cache while the
            // previous server window is more than one page behind.
            if self
                .latest_paged_message
                .is_some_and(|previous| !page.messages.iter().any(|message| message.id == previous))
            {
                self.state.messages.clear();
            }
            self.latest_paged_message = page.messages.last().map(|message| message.id);
        }
        if older || self.state.messages.len() <= PAGE_SIZE as usize {
            self.next_cursor = page.next_cursor;
        }
        merge_messages(&mut self.state.messages, page.messages, older);
        self.state.older = self.next_cursor.is_some() && self.state.messages.len() < MAX_MESSAGES;
        if !older {
            let previous = self.state.run.take();
            let tracked = previous
                .as_ref()
                .and_then(|run| page.runs.iter().find(|candidate| candidate.id == run.id));
            self.state.run = tracked
                .filter(|run| run.active())
                .or_else(|| page.runs.iter().find(|run| run.active()))
                .or_else(|| page.runs.first())
                .cloned()
                .or(previous);
        }
    }

    fn poll(&mut self) -> Result<bool, Failure> {
        let Some(previous) = self.state.run.as_ref().filter(|run| run.active()) else {
            return Ok(false);
        };
        let result = read_run(&self.api, previous.id).and_then(decode::<RunResponse>);
        let run = match result {
            Ok(result) => result.run,
            Err(error) => {
                self.poll_failures = self.poll_failures.saturating_add(1);
                self.poll_paused = !error.retryable || self.poll_failures >= 4;
                return Err(error);
            }
        };
        let changed = previous != &run || self.poll_failures > 0;
        self.poll_failures = 0;
        self.state.run = Some(run);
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

#[cfg(test)]
mod question_tests {
    use super::*;
    #[test]
    fn answers_are_bound_to_the_batch_and_validate_choices() {
        let id = Uuid::new_v4();
        let batch: Batch = serde_json::from_value(json!({"id":id,"questions":[
            {"id":"a","question":"Choose","multiple":false,"options":["One","Two"]},
            {"id":"b","question":"Name","multiple":false,"options":[]}
        ]}))
        .unwrap();
        for invalid in ["#1", "#1,2 | Name", "#0 | Name", "#3 | Name", "#1 | "] {
            assert!(batch.answer(invalid).is_none());
        }
        assert_eq!(batch.answer(""), Some(json!({"id":id,"skip":true})));
        assert_eq!(
            batch.answer("#2 | Sky"),
            Some(json!({"id":id,"answers":[
            {"id":"a","selected":["Two"]},{"id":"b","selected":[],"custom":"Sky"}]}))
        );
    }
}
