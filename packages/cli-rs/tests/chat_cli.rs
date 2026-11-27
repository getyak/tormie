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
