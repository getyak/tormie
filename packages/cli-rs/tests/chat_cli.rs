use std::process::{Command, Stdio};

#[test]
fn chat_requires_a_terminal_before_authentication() {
    for name in ["chat", "tui"] {
        let result = Command::new(env!("CARGO_BIN_EXE_tormie-native"))
            .args([name, "--base-url", "http://127.0.0.1:1"])
            .stdin(Stdio::null())
            .output()
            .unwrap();
        assert_eq!(result.status.code(), Some(2));
        assert!(result.stdout.is_empty());
        let error: serde_json::Value = serde_json::from_slice(&result.stderr).unwrap();
        assert!(
            error["error"]["message"]
                .as_str()
                .unwrap()
                .contains("terminal")
        );
    }
}

#[test]
fn chat_help_describes_both_conversation_entry_points() {
    let result = Command::new(env!("CARGO_BIN_EXE_tormie-native"))
        .args(["chat", "--help"])
        .output()
        .unwrap();
    assert!(result.status.success());
    let help = String::from_utf8(result.stdout).unwrap();
    assert!(help.contains("--conversation-id"));
    assert!(help.contains("--new"));
    assert!(help.contains("--tools"));
    assert!(help.contains("--message-only"));
    assert!(help.contains("F1"));
    assert!(help.contains("/library"));
}

#[test]
fn message_only_conflicts_with_tools_and_non_main_conversation_options() {
    for option in [
        vec!["--tools"],
        vec!["--new"],
        vec!["--conversation-id", "74f665a7-f05b-4bd3-8243-82b836915b3f"],
    ] {
        let option_name = option[0].to_owned();
        let result = Command::new(env!("CARGO_BIN_EXE_tormie-native"))
            .args(["chat", "--message-only"])
            .args(option)
            .stdin(Stdio::null())
            .output()
            .unwrap();
        assert_eq!(result.status.code(), Some(2));
        let error: serde_json::Value = serde_json::from_slice(&result.stderr).unwrap();
        assert_eq!(error["schema_version"], 1);
        let message = error["error"]["message"].as_str().unwrap();
        assert!(message.contains("--message-only"), "{message}");
        assert!(message.contains(&option_name), "{message}");
    }
}

#[test]
fn the_mac_connect_command_exposes_the_separate_chat_grant() {
    let result = Command::new(env!("CARGO_BIN_EXE_tormie-native"))
        .args(["auth", "connect", "--help"])
        .output()
        .unwrap();
    assert!(result.status.success());
    let help = String::from_utf8(result.stdout).unwrap();
    assert!(help.contains("--access"));
    assert!(help.contains("chat"));
}
