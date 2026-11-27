use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{api::Api, error::Failure, note_input::BatchRow};

pub(crate) fn key(value: &str) -> Result<(), Failure> {
    if (1..=200).contains(&value.len()) && value.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
        Ok(())
    } else {
        Err(Failure::input(
            "An idempotency key needs 1–200 visible ASCII characters without spaces.",
        ))
    }
}

pub(crate) fn preview(rows: &[BatchRow]) -> Value {
    json!({
        "dry_run": true,
        "validated": rows.len(),
        "lines": rows.iter().map(|row| row.line).collect::<Vec<_>>()
    })
}

fn row_key(batch: &str, line: usize) -> String {
    let digest = Sha256::digest(format!("{batch}:{line}"));
    format!("tormie-native:notes-import:{digest:x}")
}

pub(crate) struct Applied {
    pub summary: Value,
    pub failure: Option<Failure>,
}

pub(crate) fn apply(api: &Api, rows: &[BatchRow], batch: &str) -> Applied {
    let mut records = Vec::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        let result = api
            .create(&row.note, &row_key(batch, row.line))
            .and_then(receipt);
        match result {
            Ok(record) => records.push(json!({"line": row.line, "record": record})),
            Err(failure) => {
                return Applied {
                    summary: json!({
                        "dry_run": false,
                        "validated": rows.len(),
                        "saved": records,
                        "failed_line": row.line,
                        "pending_lines": rows[index + 1..].iter().map(|row| row.line).collect::<Vec<_>>()
                    }),
                    failure: Some(failure),
                };
            }
        }
    }
    Applied {
        summary: json!({
            "dry_run": false,
            "validated": rows.len(),
            "saved": records,
            "failed_line": null,
            "pending_lines": []
        }),
        failure: None,
    }
}

fn receipt(value: Value) -> Result<Value, Failure> {
    let record = validate_receipt(&value)?;
    Ok(json!({
        "id": record["id"],
        "version": record["version"],
        "captured_at": record["captured_at"]
    }))
}

pub(crate) fn validate_receipt(value: &Value) -> Result<&Value, Failure> {
    let record = &value["record"];
    let valid_id = record["id"]
        .as_str()
        .is_some_and(|id| Uuid::parse_str(id).is_ok());
    let valid_version = record["version"]
        .as_u64()
        .is_some_and(|version| version > 0);
    if !valid_id || !valid_version {
        return Err(Failure::operational(
            "unconfirmed_write",
            0,
            "Retry with the same input file and batch key.",
        ));
    }
    Ok(record)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_keys_are_stable_and_bound_to_batch_and_line() {
        assert_eq!(row_key("same", 2), row_key("same", 2));
        assert_ne!(row_key("same", 2), row_key("same", 3));
        assert_ne!(row_key("same", 2), row_key("new", 2));
        assert!(key(&row_key(&"x".repeat(200), 1)).is_ok());
    }
}
