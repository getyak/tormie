use super::service::{Message, Snapshot};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Body<'a> {
    Text(&'a str),
    Withheld,
    Empty,
}

pub(super) fn message_body(message: &Message) -> Body<'_> {
    if message.is_withheld() {
        return Body::Withheld;
    }
    match message.visible_text() {
        Some(text) => Body::Text(text),
        None => Body::Empty,
    }
}

pub(super) fn withheld_line(role: &str) -> &'static str {
    if role == "assistant" {
        "Reply saved. This terminal doesn't have permission to show its text. Open the conversation in Tormie to read it."
    } else {
        "Message saved. This terminal doesn't have permission to show its text. Open the conversation in Tormie to read it."
    }
}

pub(super) fn empty_line(role: &str) -> &'static str {
    if role == "assistant" {
        "This reply was saved without text."
    } else {
        "This message was saved without text."
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum CopyReply<'a> {
    Text(&'a str),
    Loading,
    Withheld,
    Empty,
    Failed,
    Missing,
}

pub(super) fn copy_reply(snapshot: Option<&Snapshot>) -> CopyReply<'_> {
    let Some(state) = snapshot else {
        return CopyReply::Loading;
    };
    if let Some(run) = &state.run
        && run.status == "complete"
    {
        if run.is_withheld() {
            return CopyReply::Withheld;
        }
        if let Some(id) = run.message_id {
            let Some(message) = state.messages.iter().find(|message| message.id == id) else {
                return CopyReply::Loading;
            };
            if message.role != "assistant" {
                return CopyReply::Missing;
            }
            return match message_body(message) {
                Body::Text(text) => CopyReply::Text(text),
                Body::Withheld => CopyReply::Withheld,
                Body::Empty => CopyReply::Empty,
            };
        }
    }
    if let Some(message) = state
        .messages
        .iter()
        .rev()
        .find(|message| message.role == "assistant")
    {
        return match message_body(message) {
            Body::Text(text) => CopyReply::Text(text),
            Body::Withheld => CopyReply::Withheld,
            Body::Empty => CopyReply::Empty,
        };
    }
    if state.run.as_ref().is_some_and(|run| run.status == "failed") {
        return CopyReply::Failed;
    }
    if state.run.as_ref().is_some_and(|run| run.active()) {
        return CopyReply::Loading;
    }
    CopyReply::Missing
}

pub(super) fn copy_notice(selection: &CopyReply<'_>) -> &'static str {
    match selection {
        CopyReply::Text(_) => "Clipboard request sent to your terminal.",
        CopyReply::Loading => {
            "The latest saved reply is loading. Use /refresh if it stays unavailable."
        }
        CopyReply::Withheld => {
            "The latest reply is saved, but this terminal doesn't have permission to show its text. Open the conversation in Tormie to read or copy it."
        }
        CopyReply::Empty => "The latest Agent reply is saved, but it has no text to copy.",
        CopyReply::Failed => {
            "The latest Agent run failed. The message was saved, but there's no reply to copy."
        }
        CopyReply::Missing => "There's no saved Agent reply to copy yet.",
    }
}
