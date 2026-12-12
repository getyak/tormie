use clap::{Args, Subcommand};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{api::Api, error::Failure};

use super::{WriteKey, message_body, nonempty};

#[derive(Subcommand)]
pub(crate) enum ConversationsCommand {
    /// List a bounded page of conversations.
    List(HistoryPage),
    /// Search conversation titles and eligible message text by literal substring.
    Search {
        #[arg(long, visible_alias = "query", value_parser = history_text::<256>)]
        q: String,
        #[command(flatten)]
        page: HistoryPage,
    },
    /// Read bounded eligible excerpts and their exact message references.
    Read {
        #[arg(long)]
        conversation_id: Uuid,
        #[arg(long)]
        message_id: Option<Uuid>,
        #[arg(long, requires = "message_id", value_parser = clap::value_parser!(u32).range(0..=10_000_000))]
        offset: Option<u32>,
        #[command(flatten)]
        page: HistoryPage,
    },
    /// Save a conversation and return its ID.
    Create {
        #[arg(long)]
        title: Option<String>,
        #[command(flatten)]
        key: WriteKey,
    },
}

#[derive(Args)]
pub(crate) struct HistoryPage {
    #[arg(long, value_parser = history_text::<1024>)]
    cursor: Option<String>,
    #[arg(long, value_parser = clap::value_parser!(u8).range(1..=20))]
    limit: Option<u8>,
}

#[derive(Subcommand)]
pub(crate) enum MessagesCommand {
    /// List a page of authorized messages from a conversation.
    List {
        #[arg(long)]
        conversation_id: Uuid,
        #[arg(long)]
        cursor: Option<String>,
        #[arg(long, default_value_t = 60, value_parser = clap::value_parser!(u8).range(1..=100))]
        limit: u8,
    },
    /// Save a human message. Use --request-ai to also request a model run.
    Create {
        #[arg(long, value_parser = nonempty)]
        text: String,
        #[arg(long)]
        conversation_id: Option<Uuid>,
        #[arg(long)]
        request_ai: bool,
        #[command(flatten)]
        key: WriteKey,
    },
}

impl ConversationsCommand {
    pub(super) fn execute(self, api: &Api) -> Result<Value, Failure> {
        match self {
            Self::List(page) => {
                let default_page = page.cursor.is_none() && page.limit.is_none();
                match history(api, "tormie_conversations_list", page.arguments()) {
                    Err(error) if error.http_status == 404 && default_page => {
                        api.get("/conversations", &[])
                    }
                    result => result,
                }
            }
            Self::Search { q, page } => {
                let mut arguments = page.arguments();
                arguments["query"] = json!(q);
                history(api, "tormie_conversations_search", arguments)
            }
            Self::Read {
                conversation_id,
                message_id,
                offset,
                page,
            } => {
                let mut arguments = page.arguments();
                arguments["conversation_id"] = json!(conversation_id);
                if let Some(id) = message_id {
                    arguments["message_id"] = json!(id);
                }
                if let Some(offset) = offset {
                    arguments["offset"] = json!(offset);
                }
                history(api, "tormie_conversations_read", arguments)
            }
            Self::Create { title, key } => {
                create_conversation(api, title.as_deref(), &key.into_key())
            }
        }
    }
}

impl MessagesCommand {
    pub(super) fn execute(self, api: &Api) -> Result<Value, Failure> {
        match self {
            Self::List {
                conversation_id,
                cursor,
                limit,
            } => message_page(api, conversation_id, limit, cursor.as_deref(), false, None),
            Self::Create {
                text,
                conversation_id,
                request_ai,
                key,
            } => {
                api.check_scope("messages:write")?;
                if request_ai {
                    api.check_scope("agent:run")?;
                    api.check_scope("messages:read")?;
                }
                let mut body = message_body(text, conversation_id);
                body["request_ai"] = json!(request_ai);
                api.post("/messages", &body, Some(&key.into_key()))
            }
        }
    }
}

pub(crate) fn create_conversation(
    api: &Api,
    title: Option<&str>,
    key: &str,
) -> Result<Value, Failure> {
    api.check_scope("messages:write")?;
    let body = match title.filter(|value| !value.is_empty()) {
        Some(title) => json!({"title": title}),
        None => json!({}),
    };
    api.post("/conversations", &body, Some(key))
}

pub(crate) fn message_page(
    api: &Api,
    conversation_id: Uuid,
    limit: u8,
    cursor: Option<&str>,
    include_runs: bool,
    timeout: Option<std::time::Duration>,
) -> Result<Value, Failure> {
    api.check_scope("messages:read")?;
    let id = conversation_id.to_string();
    let limit = limit.to_string();
    let mut query = vec![("conversation_id", id.as_str()), ("limit", limit.as_str())];
    if let Some(cursor) = cursor {
        query.push(("cursor", cursor));
    }
    if include_runs {
        query.push(("include_runs", "true"));
    }
    api.get_with_timeout("/messages", &query, timeout)
}

impl HistoryPage {
    fn arguments(self) -> Value {
        let mut arguments = json!({"limit": self.limit.unwrap_or(10)});
        if let Some(cursor) = self.cursor {
            arguments["cursor"] = json!(cursor);
        }
        arguments
    }
}

fn history(api: &Api, name: &str, arguments: Value) -> Result<Value, Failure> {
    api.check_scope("messages:read")?;
    let key = Uuid::new_v4().to_string();
    let mut response = api.post(
        "/conversation-tools/call",
        &json!({"name":name,"arguments":arguments}),
        Some(&key),
    )?;
    match response
        .as_object_mut()
        .and_then(|value| value.remove("result"))
    {
        Some(result) if result.is_object() => Ok(result),
        _ => Err(Failure::operational(
            "invalid_response",
            0,
            "Check the service's conversation history capability and retry the read.",
        )),
    }
}

fn history_text<const MAX: usize>(value: &str) -> Result<String, String> {
    let text = nonempty(value)?;
    if text.encode_utf16().count() > MAX {
        return Err("The value exceeds the conversation history limit.".into());
    }
    Ok(text)
}
