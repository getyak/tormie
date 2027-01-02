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
const RECEIPT_TIMEOUT: Duration = Duration::from_secs(5);

pub(super) enum Request {
    Send { text: String, key: Uuid },
    Retry { text: String, key: Uuid },
    CheckSend { text: String, key: Uuid },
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
    Refreshed(Snapshot),
    Synced(Snapshot),
    SyncFailed(Failure),
    Sent(Snapshot),
    Run(Run),
    SendFailed(Failure),
    SendUnconfirmed(Failure),
    SendNotSaved(Failure),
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
    pub mode: Mode,
    pub capabilities: Capabilities,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Mode {
    #[default]
    Standard,
    ScopedReadTools,
    InteractiveTools,
    MessageOnly,
}

impl Mode {
    pub(super) fn resolve(message_only: bool, tools: bool, interactive: bool) -> Self {
        if message_only {
            Self::MessageOnly
        } else if tools && interactive {
            Self::InteractiveTools
        } else if tools {
            Self::ScopedReadTools
        } else {
            Self::Standard
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum CapabilityState {
    #[default]
    Unknown,
    Advertised,
    Unavailable,
}

impl CapabilityState {
    pub(super) fn from_config(config: Option<&Value>, name: &str) -> Self {
        match config
            .and_then(|config| config.get("capabilities"))
            .and_then(|capabilities| capabilities.get(name))
        {
            Some(Value::Bool(true)) => Self::Advertised,
            Some(Value::Bool(false)) => Self::Unavailable,
            _ => Self::Unknown,
        }
    }

    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Advertised => "advertised",
            Self::Unavailable => "unavailable",
            Self::Unknown => "unknown (not advertised)",
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Capabilities {
    pub interactive_session: bool,
    pub terminal_read_tools: CapabilityState,
    pub chat_tools: CapabilityState,
    pub dsh_interactions: CapabilityState,
    pub message_only_chat: CapabilityState,
    pub shared_connections: CapabilityState,
    pub mcp_connections: CapabilityState,
    pub missing_read_scopes: Vec<String>,
}

impl Capabilities {
    pub(super) fn from_config(config: Option<&Value>, interactive_session: bool) -> Self {
        Self {
            interactive_session,
            terminal_read_tools: CapabilityState::from_config(config, "terminal_read_tools"),
            chat_tools: CapabilityState::from_config(config, "chat_tools"),
            dsh_interactions: CapabilityState::from_config(config, "dsh_interactions"),
            message_only_chat: CapabilityState::from_config(config, "message_only_chat"),
            shared_connections: CapabilityState::from_config(config, "shared_connections"),
            mcp_connections: CapabilityState::from_config(config, "mcp_connections"),
            missing_read_scopes: Vec::new(),
        }
    }

    pub(super) fn connections(&self) -> CapabilityState {
        match (self.shared_connections, self.mcp_connections) {
            (CapabilityState::Advertised, _) | (_, CapabilityState::Advertised) => {
                CapabilityState::Advertised
            }
            (CapabilityState::Unavailable, CapabilityState::Unavailable) => {
                CapabilityState::Unavailable
            }
            _ => CapabilityState::Unknown,
        }
    }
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
    #[serde(default)]
    pub status: Option<String>,
    pub agent_name: Option<String>,
    #[serde(default)]
    pub evidence_withheld: bool,
    pub evidence_state: Option<String>,
    pub citation_sources: Option<Vec<Value>>,
    #[serde(default)]
    pub citation_sources_redacted: bool,
    pub sources: Option<Vec<Value>>,
    pub history_sources: Option<Vec<Value>>,
    #[serde(default)]
    pub history_sources_redacted: bool,
    pub memory_sources: Option<Vec<Value>>,
    #[serde(default)]
    pub memory_sources_redacted: bool,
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
    #[serde(default)]
    pub evidence_withheld: bool,
    pub evidence_state: Option<String>,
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

impl Message {
    pub fn is_withheld(&self) -> bool {
        self.evidence_withheld
            || self
                .evidence_state
                .as_deref()
                .is_some_and(|state| !matches!(state, "eligible"))
    }

    pub fn visible_text(&self) -> Option<&str> {
        if self.is_withheld() {
            return None;
        }
        self.text.as_deref().filter(|text| !text.is_empty())
    }
}

impl Run {
    pub fn active(&self) -> bool {
        matches!(
            self.status.as_str(),
            "pending" | "running" | "awaiting_approval" | "waiting_for_agent"
        )
    }

    pub fn is_withheld(&self) -> bool {
        self.evidence_withheld
            || self
                .evidence_state
                .as_deref()
                .is_some_and(|state| !matches!(state, "eligible"))
    }

    pub fn visible_partial_text(&self) -> Option<&str> {
        if self.is_withheld() {
            return None;
        }
        (!self.partial_text.is_empty()).then_some(self.partial_text.as_str())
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
                let result = handle_send_request(&mut chat, &updates, text, key);
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                result
            }
            Ok(Request::Retry { text, key }) => {
                let result = handle_retry_request(&mut chat, &updates, text, key);
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                result
            }
            Ok(Request::CheckSend { text, key }) => {
                let result = handle_check_send(&mut chat, &updates, text, key);
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                result
            }
            Ok(Request::Refresh) => {
                chat.poll_paused = false;
                chat.poll_failures = 0;
                let result = chat.refresh(None, None);
                interval = chat.initial_poll_interval();
                next_poll = Instant::now() + interval;
                match result {
                    Ok(()) => updates.send(Update::Refreshed(chat.state.clone())),
                    Err(error) => updates.send(Update::ReadFailed(error)),
                }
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
                let result = chat.rename(title).map(|()| {
                    chat.poll_paused = false;
                    chat.poll_failures = 0;
                    Update::CommandDone(chat.state.clone())
                });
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
                        chat.poll_paused = false;
                        chat.poll_failures = 0;
                        Update::CommandDone(chat.state.clone())
                    });
                next_poll = Instant::now();
                command_update(&updates, result)
            }
            Ok(Request::Cancel(id)) => match chat.cancel(id) {
                Ok(()) => {
                    chat.poll_paused = false;
                    chat.poll_failures = 0;
                    next_poll = Instant::now();
                    updates
                        .send(Update::CommandDone(chat.state.clone()))
                        .and_then(|()| reconcile_finished(&mut chat, &updates))
                }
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

fn handle_send_request(
    chat: &mut ChatService,
    updates: &Sender<Update>,
    text: String,
    key: Uuid,
) -> Result<(), SendError<Update>> {
    match chat.send(text.clone(), key) {
        Ok(()) => updates
            .send(Update::Sent(chat.state.clone()))
            .and_then(|()| reconcile_finished(chat, updates)),
        Err(error) if error.retryable => settle_unknown_send(chat, updates, key, &text, error),
        Err(error) => send_failed(chat, updates, error),
    }
}

fn handle_retry_request(
    chat: &mut ChatService,
    updates: &Sender<Update>,
    text: String,
    key: Uuid,
) -> Result<(), SendError<Update>> {
    match chat.check_receipt(key, &text) {
        Receipt::Saved {
            message,
            conversation,
        } => {
            chat.apply_receipt(message, conversation);
            let _ = chat.refresh(None, Some(RECEIPT_TIMEOUT));
            finish_receipt_saved(chat, updates)
        }
        Receipt::Missing => match chat.send(text.clone(), key) {
            Ok(()) => updates
                .send(Update::Sent(chat.state.clone()))
                .and_then(|()| reconcile_finished(chat, updates)),
            Err(error) if error.retryable => settle_unknown_send(chat, updates, key, &text, error),
            Err(error) => send_failed(chat, updates, error),
        },
        Receipt::Mismatch => updates.send(Update::SendUnconfirmed(receipt_mismatch_failure())),
        Receipt::Unavailable(error) => updates.send(Update::SendUnconfirmed(error)),
    }
}

fn handle_check_send(
    chat: &mut ChatService,
    updates: &Sender<Update>,
    text: String,
    key: Uuid,
) -> Result<(), SendError<Update>> {
    match chat.check_receipt(key, &text) {
        Receipt::Saved {
            message,
            conversation,
        } => {
            chat.apply_receipt(message, conversation);
            let _ = chat.refresh(None, Some(RECEIPT_TIMEOUT));
            finish_receipt_saved(chat, updates)
        }
        Receipt::Missing => updates.send(Update::SendNotSaved(Failure::operational(
            "message_not_saved",
            404,
            "Press F6 to retry the same message.",
        ))),
        Receipt::Mismatch => updates.send(Update::SendUnconfirmed(receipt_mismatch_failure())),
        Receipt::Unavailable(error) => updates.send(Update::SendUnconfirmed(error)),
    }
}

fn finish_receipt_saved(
    chat: &ChatService,
    updates: &Sender<Update>,
) -> Result<(), SendError<Update>> {
    updates.send(Update::Sent(chat.state.clone()))
}

fn settle_unknown_send(
    chat: &mut ChatService,
    updates: &Sender<Update>,
    key: Uuid,
    text: &str,
    error: Failure,
) -> Result<(), SendError<Update>> {
    match chat.check_receipt(key, text) {
        Receipt::Saved {
            message,
            conversation,
        } => {
            chat.apply_receipt(message, conversation);
            let _ = chat.refresh(None, Some(RECEIPT_TIMEOUT));
            finish_receipt_saved(chat, updates)
        }
        Receipt::Missing => {
            updates.send(Update::State(chat.state.clone()))?;
            updates.send(Update::SendNotSaved(error))
        }
        Receipt::Mismatch => {
            updates.send(Update::State(chat.state.clone()))?;
            updates.send(Update::SendUnconfirmed(receipt_mismatch_failure()))
        }
        Receipt::Unavailable(check_error) => {
            updates.send(Update::State(chat.state.clone()))?;
            updates.send(Update::SendUnconfirmed(check_error))
        }
    }
}

fn send_failed(
    chat: &mut ChatService,
    updates: &Sender<Update>,
    error: Failure,
) -> Result<(), SendError<Update>> {
    if error.code == "conversation_busy" {
        chat.poll_paused = false;
        chat.poll_failures = 0;
        let _ = chat.refresh(None, Some(RECEIPT_TIMEOUT));
    }
    updates.send(Update::State(chat.state.clone()))?;
    updates.send(Update::SendFailed(error))
}

fn receipt_mismatch_failure() -> Failure {
    Failure::operational(
        "receipt_mismatch",
        409,
        "Keep this draft and press F5 to check the saved message again.",
    )
}

enum Receipt {
    Saved {
        message: Message,
        conversation: Option<Uuid>,
    },
    Missing,
    Mismatch,
    Unavailable(Failure),
}

fn receipt_from_inspection(
    value: &Value,
    key: Uuid,
    text: &str,
    user: Option<&str>,
    conversation: Option<Uuid>,
) -> Receipt {
    let Some(message) = value.get("message").filter(|message| message.is_object()) else {
        return Receipt::Mismatch;
    };
    let message_id = message
        .get("id")
        .and_then(Value::as_str)
        .and_then(|id| Uuid::parse_str(id).ok());
    let conversation_id = message
        .get("conversation_id")
        .and_then(Value::as_str)
        .and_then(|id| Uuid::parse_str(id).ok());
    let matched = message_id == Some(key)
        && user.is_some()
        && message.get("user_id").and_then(Value::as_str) == user
        && message.get("role").and_then(Value::as_str) == Some("user")
        && message.get("status").and_then(Value::as_str) == Some("complete")
        && message.get("text").and_then(Value::as_str) == Some(text)
        && conversation_id.is_some()
        && conversation.is_none_or(|expected| Some(expected) == conversation_id);
    if !matched {
        return Receipt::Mismatch;
    }
    match serde_json::from_value::<Message>(message.clone()) {
        Ok(message) => Receipt::Saved {
            message,
            conversation: conversation_id,
        },
        Err(_) => Receipt::Mismatch,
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
        if args.tools && !interactive {
            api.check_scope("records:read")?;
            api.check_scope("space:read")?;
        }
        let config = match api.get("/config", &[]) {
            Ok(config) => Some(config),
            Err(error) if args.tools || args.message_only => return Err(error),
            Err(_) => None,
        };
        let available = |name: &str| {
            CapabilityState::from_config(config.as_ref(), name) == CapabilityState::Advertised
        };
        let tool_mode = if args.tools {
            let (capability, mode) = if interactive {
                ("chat_tools", "1")
            } else {
                ("terminal_read_tools", "read")
            };
            if !available(capability) {
                return Err(Failure::operational(
                    "terminal_tools_unavailable",
                    409,
                    "Use a service advertising chat tools, or open a plain chat.",
                ));
            }
            Some((mode, interactive && available("dsh_interactions")))
        } else {
            None
        };
        if args.message_only && !available("message_only_chat") {
            let mut error = Failure::operational(
                "message_only_unavailable",
                409,
                "Use a service that supports message-only chat.",
            );
            error.message = "This service does not support message-only chat.".into();
            return Err(error);
        }
        let mode = Mode::resolve(args.message_only, args.tools, interactive);
        let mut capabilities = Capabilities::from_config(config.as_ref(), interactive);
        if !interactive {
            capabilities.missing_read_scopes = ["records:read", "space:read"]
                .into_iter()
                .filter(|scope| !api.has_scope(scope))
                .map(str::to_owned)
                .collect();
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
                mode,
                capabilities,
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

    fn check_receipt(&self, key: Uuid, text: &str) -> Receipt {
        let result = self.api.get_with_timeout(
            &format!("/messages/{key}/inspection"),
            &[],
            Some(RECEIPT_TIMEOUT),
        );
        match result {
            Ok(value) => receipt_from_inspection(
                &value,
                key,
                text,
                self.api.session()["user"]["id"].as_str(),
                self.state
                    .conversation
                    .as_ref()
                    .map(|conversation| conversation.id),
            ),
            Err(error) if error.http_status == 404 && error.code == "not_found" => Receipt::Missing,
            Err(error) => Receipt::Unavailable(error),
        }
    }

    fn apply_receipt(&mut self, message: Message, conversation: Option<Uuid>) {
        if self.state.conversation.is_none()
            && let Some(id) = conversation
        {
            self.state.conversation = Some(Conversation { id, title: None });
        }
        merge_messages(&mut self.state.messages, vec![message], false);
        self.poll_paused = false;
        self.poll_failures = 0;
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
        let account = self.state.account.clone();
        let mode = self.state.mode;
        let capabilities = self.state.capabilities.clone();
        self.state = Snapshot {
            account,
            conversation,
            new_title,
            mode,
            capabilities,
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
#[path = "service_receipt_tests.rs"]
mod receipt_tests;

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

#[cfg(test)]
mod visibility_tests {
    use super::*;

    #[test]
    fn server_withheld_message_and_run_parse_without_a_visible_body() {
        let message_id = Uuid::new_v4();
        let conversation_id = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let message: Message = serde_json::from_value(json!({
            "id": message_id,
            "conversation_id": conversation_id,
            "role": "assistant",
            "status": "complete",
            "created_at": "2027-01-02T00:00:00.000Z",
            "text": "",
            "evidence_state": "unavailable",
            "sources": [],
            "evidence_withheld": true
        }))
        .unwrap();
        assert!(message.is_withheld());
        assert_eq!(message.status.as_deref(), Some("complete"));
        assert_eq!(message.evidence_state.as_deref(), Some("unavailable"));
        assert_eq!(message.visible_text(), None);

        let run: Run = serde_json::from_value(json!({
            "id": run_id,
            "conversation_id": conversation_id,
            "agent_id": "tormie",
            "status": "complete",
            "kind": "conversation",
            "created_at": "2027-01-02T00:00:00.000Z",
            "partial_text": "",
            "sources": [],
            "evidence_withheld": true
        }))
        .unwrap();
        assert!(run.is_withheld());
        assert_eq!(run.message_id, None);
        assert_eq!(run.visible_partial_text(), None);

        let page: MessagePage = decode(json!({
            "conversation_id": conversation_id,
            "messages": [{
                "id": message_id,
                "conversation_id": conversation_id,
                "role": "assistant",
                "status": "complete",
                "text": "",
                "evidence_state": "unavailable",
                "sources": [],
                "evidence_withheld": true
            }],
            "next_cursor": null,
            "runs": [{
                "id": run_id,
                "conversation_id": conversation_id,
                "status": "complete",
                "kind": "conversation",
                "created_at": "2027-01-02T00:00:00.000Z",
                "partial_text": "",
                "sources": [],
                "evidence_withheld": true
            }]
        }))
        .unwrap();
        assert_eq!(page.messages[0].visible_text(), None);
        assert_eq!(page.runs[0].visible_partial_text(), None);
    }

    #[test]
    fn visible_body_ignores_cached_text_when_visibility_flags_withhold_it() {
        let id = Uuid::new_v4();
        for message in [
            json!({"id": id, "role": "assistant", "text": "SYNTHETIC_CACHED_BODY", "evidence_withheld": true}),
            json!({"id": id, "role": "assistant", "text": "SYNTHETIC_CACHED_BODY", "evidence_state": "unavailable"}),
            json!({"id": id, "role": "assistant", "text": "SYNTHETIC_CACHED_BODY", "evidence_state": "scope_required"}),
        ] {
            let message: Message = serde_json::from_value(message).unwrap();
            assert!(message.is_withheld());
            assert_eq!(message.visible_text(), None, "{message:?}");
        }
        for run in [
            json!({"id": Uuid::new_v4(), "status": "running", "partial_text": "SYNTHETIC_CACHED_PARTIAL", "evidence_withheld": true}),
            json!({"id": Uuid::new_v4(), "status": "complete", "partial_text": "SYNTHETIC_CACHED_PARTIAL", "evidence_state": "unavailable"}),
        ] {
            let run: Run = serde_json::from_value(run).unwrap();
            assert!(run.is_withheld());
            assert_eq!(run.visible_partial_text(), None, "{run:?}");
        }
    }

    #[test]
    fn saved_body_remains_visible_for_authorized_and_truly_empty_messages() {
        let id = Uuid::new_v4();
        let message: Message = serde_json::from_value(json!({
            "id": id, "role": "assistant", "status": "complete", "text": "SYNTHETIC_REAL_ANSWER"
        }))
        .unwrap();
        assert!(!message.is_withheld());
        assert_eq!(message.visible_text(), Some("SYNTHETIC_REAL_ANSWER"));

        let eligible: Message = serde_json::from_value(json!({
            "id": id, "role": "assistant", "text": "SYNTHETIC_ELIGIBLE_ANSWER", "evidence_state": "eligible"
        }))
        .unwrap();
        assert!(!eligible.is_withheld());
        assert_eq!(eligible.visible_text(), Some("SYNTHETIC_ELIGIBLE_ANSWER"));

        let empty: Message = serde_json::from_value(json!({
            "id": id, "role": "assistant", "status": "complete", "text": ""
        }))
        .unwrap();
        assert!(!empty.is_withheld());
        assert_eq!(empty.visible_text(), None);

        let run: Run = serde_json::from_value(json!({
            "id": Uuid::new_v4(), "status": "running", "partial_text": "SYNTHETIC_STREAMING_PARTIAL"
        }))
        .unwrap();
        assert_eq!(run.visible_partial_text(), Some("SYNTHETIC_STREAMING_PARTIAL"));
    }
}

#[cfg(test)]
mod capability_tests {
    use super::*;

    #[test]
    fn capability_flags_distinguish_unknown_false_and_true() {
        let config = json!({
            "capabilities": {
                "terminal_read_tools": true,
                "chat_tools": false,
                "dsh_interactions": "yes"
            }
        });
        let caps = Capabilities::from_config(Some(&config), false);
        assert_eq!(caps.terminal_read_tools, CapabilityState::Advertised);
        assert_eq!(caps.chat_tools, CapabilityState::Unavailable);
        assert_eq!(caps.dsh_interactions, CapabilityState::Unknown);
        assert_eq!(caps.message_only_chat, CapabilityState::Unknown);
        assert_eq!(caps.shared_connections, CapabilityState::Unknown);
        assert!(!caps.interactive_session);
        assert_eq!(
            CapabilityState::Unknown.label(),
            "unknown (not advertised)"
        );
        assert_eq!(CapabilityState::Advertised.label(), "advertised");
        assert_eq!(CapabilityState::Unavailable.label(), "unavailable");

        let missing = Capabilities::from_config(None, true);
        assert!(missing.interactive_session);
        assert_eq!(missing.terminal_read_tools, CapabilityState::Unknown);
        assert_eq!(missing.message_only_chat, CapabilityState::Unknown);
        assert_eq!(missing.connections(), CapabilityState::Unknown);

        let advertised = Capabilities {
            shared_connections: CapabilityState::Advertised,
            mcp_connections: CapabilityState::Unknown,
            ..Capabilities::default()
        };
        assert_eq!(advertised.connections(), CapabilityState::Advertised);
        let uncertain = Capabilities {
            shared_connections: CapabilityState::Unavailable,
            mcp_connections: CapabilityState::Unknown,
            ..Capabilities::default()
        };
        assert_eq!(uncertain.connections(), CapabilityState::Unknown);
        let unavailable = Capabilities {
            shared_connections: CapabilityState::Unavailable,
            mcp_connections: CapabilityState::Unavailable,
            ..Capabilities::default()
        };
        assert_eq!(unavailable.connections(), CapabilityState::Unavailable);
    }

    #[test]
    fn mode_resolution_distinguishes_normal_scoped_interactive_and_message_only() {
        assert_eq!(Mode::resolve(false, false, false), Mode::Standard);
        assert_eq!(Mode::resolve(false, false, true), Mode::Standard);
        assert_eq!(Mode::resolve(false, true, false), Mode::ScopedReadTools);
        assert_eq!(Mode::resolve(false, true, true), Mode::InteractiveTools);
        assert_eq!(Mode::resolve(true, false, true), Mode::MessageOnly);
        assert_eq!(Mode::resolve(true, false, false), Mode::MessageOnly);
    }

    #[test]
    fn redacted_source_flags_parse_from_synthetic_messages() {
        let message: Message = serde_json::from_value(json!({
            "id": Uuid::new_v4(),
            "role": "assistant",
            "text": "Synthetic answer",
            "citation_sources": [{"record_id": Uuid::new_v4(), "version": 1}],
            "citation_sources_redacted": true,
            "history_sources": [],
            "history_sources_redacted": true,
            "memory_sources": [],
            "memory_sources_redacted": true
        }))
        .unwrap();
        assert!(message.citation_sources_redacted);
        assert!(message.history_sources_redacted);
        assert!(message.memory_sources_redacted);
        let defaults: Message = serde_json::from_value(json!({
            "id": Uuid::new_v4(), "role": "user", "text": "Synthetic question"
        }))
        .unwrap();
        assert!(!defaults.citation_sources_redacted);
        assert!(!defaults.history_sources_redacted);
        assert!(!defaults.memory_sources_redacted);
    }
}
