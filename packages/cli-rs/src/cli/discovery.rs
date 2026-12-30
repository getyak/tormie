//! Describe the same tree clap uses to parse requests. Payload schemas and
//! permissions stay separate from argv, especially for commands that can write.
use std::any::TypeId;

use clap::{Arg, ArgAction, Command, CommandFactory};
use serde_json::{Map, Value, json};
use uuid::Uuid;

use super::{Cli, Failure, discovery, note_schema};

pub(super) fn entry(name: &str, effect: &str, scopes: &[&str]) -> Value {
    let mut row = json!({"command":name,"effect":effect,"required_scopes":scopes});
    match name {
        "messages create" => {
            row["when_request_ai"] = json!({
                "effect":"provider_run","additional_scopes":["agent:run","messages:read"]
            })
        }
        "chat" | "ask" => {
            if name == "chat" {
                row["aliases"] = json!(["tui"]);
            }
            row["conditional_scopes"] = json!([
                {"scope":"records:read","when":"--tools with a scoped token"},
                {"scope":"space:read","when":"--tools with a scoped token"}
            ]);
        }
        "tokens create" => row["sensitive_output"] = json!(true),
        "auth login" => row["sensitive_output_flag"] = json!("--token-stdout"),
        "import" | "import flomo" | "notes import" | "add" => {
            row["default"] = json!(if name == "add" { "write" } else { "dry_run" });
            row["dry_run_scopes"] = json!([]);
        }
        "harness" => {
            row["conditional_scopes"] = json!([
                {"scope":"records:write","when":"--write"},
                {"scope":"messages:write","when":"--write"},
                {"scope":"agent:run","when":"--write --agent"}
            ])
        }
        "export" => row["notes_only_scopes"] = json!(["records:read"]),
        _ => {}
    }
    row
}

fn field_name(arg: &Arg) -> String {
    arg.get_long()
        .unwrap_or(arg.get_id().as_str())
        .replace('-', "_")
}

fn field_type(arg: &Arg) -> Value {
    let id = arg.get_value_parser().type_id();
    if !arg.get_action().takes_values() || id == TypeId::of::<bool>() {
        json!({"type": "boolean"})
    } else if [
        TypeId::of::<u8>(),
        TypeId::of::<u16>(),
        TypeId::of::<u32>(),
        TypeId::of::<u64>(),
        TypeId::of::<usize>(),
    ]
    .iter()
    .any(|number| id == *number)
    {
        json!({"type": "integer", "minimum": 0})
    } else if id == TypeId::of::<Uuid>() {
        json!({"type": "string", "format": "uuid"})
    } else {
        let mut field = json!({"type": "string"});
        let values: Vec<_> = arg
            .get_possible_values()
            .into_iter()
            .filter(|choice| !choice.is_hide_set())
            .map(|choice| choice.get_name().to_owned())
            .collect();
        if !values.is_empty() {
            field["enum"] = json!(values);
        }
        field
    }
}

fn field(command: &Command, arg: &Arg) -> Value {
    let mut result = field_type(arg);
    if matches!(arg.get_action(), ArgAction::Append)
        || arg
            .get_num_args()
            .is_some_and(|range| range.max_values() > 1)
    {
        result = json!({"type":"array","items":result});
    }
    if let Some(flag) = arg.get_long() {
        result["flag"] = json!(format!("--{flag}"));
        if result["type"] == "boolean" {
            result["takes_value"] = json!(arg.get_action().takes_values());
        }
        if let Some(aliases) = arg.get_visible_aliases() {
            result["aliases"] = json!(
                aliases
                    .iter()
                    .map(|alias| format!("--{alias}"))
                    .collect::<Vec<_>>()
            );
        }
    } else {
        result["position"] = json!(arg.get_index());
    }
    if let Some(separator) = arg.get_value_delimiter() {
        result["value_delimiter"] = json!(separator);
    }
    if arg.get_action().takes_values()
        && let [value] = arg.get_default_values()
        && let Some(default) = value.to_str()
    {
        match result["type"].as_str() {
            Some("string") => result["default"] = json!(default),
            Some("integer") => {
                if let Ok(number) = default.parse::<u64>() {
                    result["default"] = json!(number);
                }
            }
            _ => {}
        }
    }
    if let Some(description) = arg.get_help() {
        result["description"] = json!(description.to_string());
    }
    let conflicts: Vec<_> = command
        .get_arg_conflicts_with(arg)
        .into_iter()
        .map(field_name)
        .collect();
    if !conflicts.is_empty() {
        result["conflicts_with"] = json!(conflicts);
    }
    result
}

// Some switches belong to a parent before the final subcommand (e.g.
// 'agent workspace --agent ID files'). Describe their position explicitly.
fn flags(path: &[&Command], name: &str, required_flags: &Value) -> Value {
    let mut fields = Map::new();
    let mut required = Vec::new();
    for (index, command) in path.iter().enumerate() {
        let leaf = index + 1 == path.len();
        for arg in command.get_arguments() {
            if arg.is_hide_set()
                || matches!(
                    arg.get_action(),
                    ArgAction::Help
                        | ArgAction::HelpShort
                        | ArgAction::HelpLong
                        | ArgAction::Version
                )
            {
                continue;
            }
            let key = field_name(arg);
            if !leaf && (arg.is_global_set() || command.is_args_conflicts_with_subcommands_set()) {
                continue;
            }
            if !leaf && name.starts_with("library pages ") {
                // Legacy options before the action are repeated at the leaf.
                continue;
            }
            let mut property = field(command, arg);
            if !leaf {
                property["before_subcommand"] = json!(path[index + 1].get_name());
            }
            if arg.is_required_set()
                || required_flags
                    .as_array()
                    .is_some_and(|keys| keys.contains(&property["flag"]))
            {
                required.push(key.clone());
            }
            fields.insert(key, property);
        }
    }
    let mut schema = json!({"type":"object", "properties":fields,"required":required,"additionalProperties":false});
    let leaf = path.last().unwrap();
    let mut groups = Vec::new();
    for group in leaf.get_groups().filter(|g| g.is_required_set()) {
        let choices: Vec<_> = group
            .get_args()
            .filter_map(|id| leaf.get_arguments().find(|arg| arg.get_id() == id))
            .map(|arg| json!({"required":[field_name(arg)]}))
            .collect();
        if !choices.is_empty() {
            groups.push(if group.clone().is_multiple() {
                json!({"anyOf": choices})
            } else {
                json!({"oneOf": choices})
            });
        }
    }
    if !groups.is_empty() {
        schema["allOf"] = json!(groups);
    }
    schema
}

fn enrich(schema: &mut Value, words: &[String], flag_schema: Value) -> Result<(), Failure> {
    match words
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["notes", "create" | "import"] => {
            let mut note = note_schema(words)?;
            if let Some(line) = note.get("line_schema") {
                note["input_schema"] = line.clone();
            }
            schema
                .as_object_mut()
                .unwrap()
                .extend(note.as_object().unwrap().clone());
        }
        ["auth", action @ ("connect" | "status" | "disconnect")] => {
            // Preserve the v1 compatibility payload for existing callers.
            // flags_schema includes --access and every accepted global flag.
            let properties = if *action == "connect" {
                json!({"app":{"type":"string"},"base_url":{"type":"string"},
                    "expected_email":{"type":"string"},"expected_user_id":{"type":"string"}})
            } else {
                json!({})
            };
            schema["input_schema"] = json!({"type":"object","properties":properties,"required":[],"additionalProperties":false});
            schema["flags_only"] = json!(true);
            schema["example"] = if *action == "connect" {
                json!("tormie auth connect --expected-email ADDRESS")
            } else {
                json!(format!("tormie auth {action}"))
            };
        }
        ["library", "pages", action] => {
            schema["input_schema"] = crate::knowledge::page_schema(action);
        }
        _ => {}
    }
    if schema.get("input_schema").is_none() {
        schema["flags_only"] = json!(true);
        schema["input_schema"] = flag_schema.clone();
    }
    schema["flags_schema"] = flag_schema;
    Ok(())
}

fn align_flag_constraints(schema: &mut Value, payload: &Value) {
    let Some(properties) = payload.get("properties").and_then(Value::as_object) else {
        return;
    };
    let Some(flags) = schema
        .get_mut("flags_schema")
        .and_then(|flags| flags.get_mut("properties"))
        .and_then(Value::as_object_mut)
    else {
        return;
    };
    for (name, payload_property) in properties {
        let (Some(payload_property), Some(flag)) = (
            payload_property.as_object(),
            flags.get_mut(name).and_then(Value::as_object_mut),
        ) else {
            continue;
        };
        if flag.get("type") != payload_property.get("type") {
            continue;
        }
        for key in [
            "minimum",
            "maximum",
            "minLength",
            "maxLength",
            "minItems",
            "maxItems",
            "default",
        ] {
            if let Some(value) = payload_property.get(key) {
                flag.insert(key.to_owned(), value.clone());
            }
        }
    }
}

pub(super) fn schema(words: &[String]) -> Result<Value, Failure> {
    let inventory = discovery(false);
    if words.is_empty() {
        return Ok(inventory);
    }
    let mut root = Cli::command();
    root.build();
    let mut path = vec![&root];
    let mut canonical = Vec::new();
    for word in words {
        let cmd = path.last().unwrap().find_subcommand(word).ok_or_else(|| {
            Failure::input("Unknown command. Use tormie help --json to list commands.")
        })?;
        canonical.push(cmd.get_name().to_owned());
        path.push(cmd);
    }
    if canonical[0] == "space" {
        canonical.splice(0..1, ["library".to_string(), "pages".to_string()]);
    }
    let name = canonical.join(" ");
    let entries = inventory["commands"].as_array().unwrap();
    let mut schema = entries
        .iter()
        .find(|row| row["command"] == name)
        .cloned()
        .unwrap_or_else(|| json!({}));
    let prefix = format!("{name} ");
    let children: Vec<_> = entries
        .iter()
        .filter(|row| {
            row["command"]
                .as_str()
                .is_some_and(|s| s.starts_with(&prefix))
        })
        .map(|row| {
            let mut child = row.clone();
            child.as_object_mut().unwrap().remove("input_schema");
            child
        })
        .collect();
    if !children.is_empty() {
        schema["commands"] = json!(children);
        if name == "context" {
            schema["default_command"] = json!("context get");
            schema["flags_schema"] = flags(&path, &name, &Value::Null);
        }
    }
    if schema.get("command").is_some() {
        let leaf = path.last().unwrap();
        if schema.get("description").is_none()
            && let Some(about) = leaf.get_about()
        {
            schema["description"] = json!(about.to_string());
        }
        let flag_schema = flags(&path, &name, &schema["required_flags"]);
        enrich(&mut schema, &canonical, flag_schema)?;
    } else if schema.get("commands").is_none() {
        return Err(Failure::input("No schema is available for this command."));
    }
    let payload = schema.get("input_schema").cloned().or_else(|| {
        (name == "context").then(|| {
            entries
                .iter()
                .find(|row| row["command"] == "context get")
                .and_then(|row| row.get("input_schema"))
                .cloned()
        })?
    });
    if let Some(payload) = payload {
        align_flag_constraints(&mut schema, &payload);
    }
    schema["schema_version"] = json!(1);
    schema["product"] = json!("Tormie");
    Ok(schema)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_parser_leaf_has_a_scope_and_effect_contract() {
        fn walk(cmd: &Command, path: &mut Vec<String>) {
            if !cmd.has_subcommands() {
                let item = schema(path).unwrap_or_else(|_| panic!("unlisted command {path:?}"));
                assert!(item["required_scopes"].is_array(), "{path:?}");
                assert!(item["effect"].is_string(), "{path:?}");
                assert!(item["flags_schema"].is_object(), "{path:?}");
            }
            for child in cmd.get_subcommands().filter(|child| !child.is_hide_set()) {
                path.push(child.get_name().to_owned());
                walk(child, path);
                path.pop();
            }
        }
        let mut root = Cli::command();
        root.build();
        walk(&root, &mut Vec::new());
    }
}
