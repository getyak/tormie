use super::{checked_array, identifier, invalid_response};
use crate::api::Api;
use crate::error::Failure;
use serde_json::{Value, json};
use uuid::Uuid;

pub(super) fn execute(api: &Api, write: bool, call_agent: bool) -> Result<Value, Failure> {
    api.check_scope("records:read")?;
    api.check_scope("messages:read")?;
    if write {
        api.check_scope("records:write")?;
        api.check_scope("messages:write")?;
    }
    if call_agent {
        api.check_scope("agent:run")?;
    }
    if api.get("/config", &[])?["product"] != "Tormie" {
        return Err(invalid_response());
    }
    let mut checks = vec!["configuration", "authenticated_workspace"];
    checked_array(&api.get("/records", &[("limit", "1")])?, "records")?;
    checks.push("record_pagination");
    checked_array(&api.get("/conversations", &[])?, "conversations")?;
    checks.push("conversation_list");
    checked_array(
        &api.get("/sync", &[("cursor", "0"), ("limit", "1")])?,
        "changes",
    )?;
    checks.push("sync_cursor");

    if write {
        let marker = Uuid::new_v4();
        let text = format!("Synthetic Tormie harness record {marker}.");
        let created = api.post(
            "/records",
            &json!({
                "text": text,
                "tags": ["synthetic/harness"],
                "meta": { "schema_version": 1, "source": "cli", "synthetic": true },
            }),
            Some(&format!("harness-note:{marker}")),
        )?;
        let note_id = identifier(&created["record"]["id"])?;
        let detail = api.get(&format!("/records/{note_id}"), &[])?;
        let record = &detail["record"];
        if record["text"] != text || record["version"] != 1 {
            return Err(invalid_response());
        }
        checks.push("synthetic_record_persistence");
        let conversation = api.post(
            "/conversations",
            &json!({"title": "Synthetic harness"}),
            None,
        )?;
        let conversation_id = identifier(&conversation["conversation"]["id"])?;
        let sources = json!([{ "record_id": note_id, "version": 1, "quote": text }]);
        let sent = api.post(
            "/messages",
            &json!({
                "conversation_id": conversation_id,
                "text": "Synthetic harness reference check.",
                "sources": sources,
                "request_ai": false,
            }),
            Some(&format!("harness-message:{marker}")),
        )?;
        let message_id = identifier(&sent["message"]["id"])?;
        let messages = api.get(
            "/messages",
            &[("conversation_id", conversation_id), ("limit", "60")],
        )?;
        if sent["message"]["role"] != "user"
            || !checked_array(&messages, "messages")?
                .iter()
                .any(|msg| msg["id"] == message_id)
        {
            return Err(invalid_response());
        }
        checks.push("synthetic_conversation_message_persistence");
        if call_agent {
            let result = api.post(
                "/agent/run",
                &json!({
                    "conversation_id": conversation_id,
                    "text": "Reply with a brief acknowledgement of this synthetic harness test.",
                    "sources": sources,
                }),
                Some(&format!("harness-agent:{marker}")),
            )?;
            identifier(&result["message"]["id"])?;
            let run_id = identifier(&result["run"]["id"])?;
            checks.push("synthetic_agent_dispatch");
            return Ok(json!({"ok": true, "synthetic": true, "checks": checks,
                "providerCompletionVerified": false, "runId": run_id}));
        }
    }
    Ok(
        json!({"ok": true, "synthetic": write, "checks": checks, "providerCompletionVerified": false}),
    )
}
