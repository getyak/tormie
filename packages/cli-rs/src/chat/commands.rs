use std::borrow::Cow;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Command {
    Help,
    Hotkeys,
    Guide,
    Exit,
    Status,
    New,
    Resume,
    Main,
    Rename,
    Stop,
    Answer,
    Skip,
    Refresh,
    Retry,
    Copy,
}

pub(super) struct Spec {
    pub command: Command,
    pub name: &'static str,
    pub aliases: &'static [&'static str],
    pub arguments: &'static str,
    pub description: &'static str,
}

use Command::*;

pub(super) const COMMANDS: &[Spec] = &[
    Spec {
        command: Help,
        name: "help",
        aliases: &["commands"],
        arguments: "",
        description: "Show all chat commands and help",
    },
    Spec {
        command: Guide,
        name: "library",
        aliases: &["cli", "guide"],
        arguments: "[filter]",
        description: "F1 · Find questions, chat modes and notes read examples",
    },
    Spec {
        command: Hotkeys,
        name: "hotkeys",
        aliases: &[],
        arguments: "",
        description: "Show terminal shortcuts",
    },
    Spec {
        command: New,
        name: "new",
        aliases: &[],
        arguments: "[title]",
        description: "Start a fresh conversation",
    },
    Spec {
        command: Resume,
        name: "resume",
        aliases: &["sessions"],
        arguments: "[UUID]",
        description: "Find or open a saved conversation",
    },
    Spec {
        command: Main,
        name: "main",
        aliases: &[],
        arguments: "",
        description: "Return to your primary conversation",
    },
    Spec {
        command: Rename,
        name: "rename",
        aliases: &["name"],
        arguments: "<title>",
        description: "Rename this conversation",
    },
    Spec {
        command: Status,
        name: "status",
        aliases: &["session", "sources", "mode"],
        arguments: "",
        description: "Check mode, readable sources and latest answer basis",
    },
    Spec {
        command: Answer,
        name: "answer",
        aliases: &[],
        arguments: "<reply>",
        description: "Answer a question with text or #1 (use | between questions)",
    },
    Spec {
        command: Skip,
        name: "skip",
        aliases: &[],
        arguments: "",
        description: "Skip the open question batch",
    },
    Spec {
        command: Stop,
        name: "stop",
        aliases: &["abort"],
        arguments: "",
        description: "Cancel the current Agent run",
    },
    Spec {
        command: Refresh,
        name: "refresh",
        aliases: &[],
        arguments: "",
        description: "Reload saved messages",
    },
    Spec {
        command: Retry,
        name: "retry",
        aliases: &[],
        arguments: "",
        description: "Retry an unconfirmed send with the same key",
    },
    Spec {
        command: Copy,
        name: "copy",
        aliases: &[],
        arguments: "",
        description: "Copy the latest saved Agent reply",
    },
    Spec {
        command: Exit,
        name: "exit",
        aliases: &["quit"],
        arguments: "",
        description: "Close the terminal view",
    },
];

pub(super) enum Input<'a> {
    Message(Cow<'a, str>),
    Command(&'static Spec, &'a str),
    Unknown,
}

pub(super) fn parse(text: &str) -> Input<'_> {
    let start = text.trim_start();
    if start.starts_with("//") && !text.contains('\n') && command_input(&start[1..]).is_some() {
        let indent = &text[..text.len() - start.len()];
        let literal = &start[1..];
        return Input::Message(Cow::Owned(format!("{indent}{literal}")));
    }
    if let Some((name, argument)) = command_input(text) {
        return COMMANDS
            .iter()
            .find(|spec| matches_name(spec, name, str::eq_ignore_ascii_case))
            .map_or(Input::Unknown, |spec| Input::Command(spec, argument.trim()));
    }
    Input::Message(Cow::Borrowed(text))
}

pub(super) fn suggestions(text: &str) -> Vec<&'static Spec> {
    let Some((prefix, "")) = command_input(text) else {
        return Vec::new();
    };
    let prefix = prefix.to_ascii_lowercase();
    COMMANDS
        .iter()
        .filter(|spec| matches_name(spec, &prefix, |name, prefix| name.starts_with(prefix)))
        .collect()
}

fn command_input(text: &str) -> Option<(&str, &str)> {
    let rest = text.trim_start().strip_prefix('/')?;
    // A pasted transcript, code block or multiline draft remains normal message text.
    if text.contains('\n') {
        return None;
    }
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    let (name, argument) = rest.split_at(end);
    name.bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        .then_some((name, argument))
}

fn matches_name(spec: &Spec, text: &str, matches: impl Fn(&str, &str) -> bool) -> bool {
    matches(spec.name, text) || spec.aliases.iter().any(|alias| matches(alias, text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_standalone_single_line_commands_dispatch() {
        assert!(matches!(parse("  /QUIT  "), Input::Command(spec, "") if spec.command == Exit));
        assert!(
            matches!(parse("/rename 中文 title"), Input::Command(spec, "中文 title") if spec.command == Rename)
        );
        assert!(matches!(parse("/oops"), Input::Unknown));
        for original in [
            "/exit\n",
            "/exit\ntext",
            "use /exit",
            "/tmp/archive",
            "/tmp.txt",
            "//server/share",
            "//exit\ntext",
            "\n//exit",
        ] {
            assert!(matches!(parse(original), Input::Message(text) if text == original));
        }
        assert!(matches!(parse("  //exit"), Input::Message(text) if text == "  /exit"));
        assert_eq!(suggestions("/qu")[0].command, Exit);
    }

    #[test]
    fn guide_and_status_are_reachable_from_the_command_menu() {
        for input in ["/status", "/session", "/sources", "/mode"] {
            assert!(
                matches!(parse(input), Input::Command(spec, "") if spec.command == Status),
                "{input}"
            );
        }
        for input in ["/library", "/cli", "/guide"] {
            assert!(
                matches!(parse(input), Input::Command(spec, "") if spec.command == Guide),
                "{input}"
            );
        }
        let status = COMMANDS.iter().find(|spec| spec.command == Status).unwrap();
        assert!(status.description.contains("mode"), "{}", status.description);
        assert!(status.description.contains("answer"), "{}", status.description);
        let guide = COMMANDS.iter().find(|spec| spec.command == Guide).unwrap();
        assert!(guide.description.contains("questions"), "{}", guide.description);
    }
}
