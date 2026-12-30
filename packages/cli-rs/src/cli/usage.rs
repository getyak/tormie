use std::env;
use std::io::{self, IsTerminal, Write};
use std::process::ExitCode;

use clap::error::{ContextKind, ContextValue, ErrorKind};
use clap::{ArgMatches, Command, CommandFactory};
use serde_json::json;

use super::{Cli, Failure};

fn help_target<'a>(mut command: &'a Command, mut matches: &ArgMatches) -> &'a Command {
    if let Some(("help" | "schema", args)) = matches.subcommand()
        && let Some(words) = args.get_many::<String>("command")
    {
        for name in words {
            let Some(child) = command.find_subcommand(name) else {
                break;
            };
            command = child;
        }
    } else {
        while let Some((name, nested)) = matches.subcommand() {
            let Some(child) = command.find_subcommand(name) else {
                break;
            };
            command = child;
            matches = nested;
        }
    }
    command
}

fn suggestion<'a>(error: &clap::Error, command: &'a Command) -> Option<&'a str> {
    // A missing group, e.g. "tormie login", is unambiguous if only one
    // group owns that command. Only suggest names from the command tree.
    if let Some(ContextValue::String(word)) = error.get(ContextKind::InvalidSubcommand) {
        let mut owners = command
            .get_subcommands()
            .filter_map(|group| group.find_subcommand(word));
        if let (Some(child), None) = (owners.next(), owners.next()) {
            return child.get_bin_name();
        }
    }
    let ContextValue::Strings(names) = error.get(ContextKind::SuggestedSubcommand)? else {
        return None;
    };
    // clap sorts candidates in ascending order of similarity.
    command.find_subcommand(names.last()?)?.get_bin_name()
}

fn context_string(error: &clap::Error, kind: ContextKind) -> Option<&str> {
    match error.get(kind)? {
        ContextValue::String(value) => Some(value.as_str()),
        _ => None,
    }
}

fn context_strings(error: &clap::Error, kind: ContextKind) -> Vec<String> {
    match error.get(kind) {
        Some(ContextValue::String(value)) => vec![value.clone()],
        Some(ContextValue::Strings(values)) => values.clone(),
        _ => Vec::new(),
    }
}

// Map clap context values to registered command-tree names. Raw input values
// are never echoed because they may contain credentials or note text.
fn known_arg(command: &Command, raw: &str) -> Option<String> {
    let token = raw.split_whitespace().next()?.trim_end_matches(',');
    let name = token.trim_start_matches('-');
    if name.is_empty() {
        return None;
    }
    for arg in command.get_arguments() {
        if let Some(long) = arg.get_long()
            && long == name
        {
            return Some(format!("--{long}"));
        }
        if token.starts_with('-')
            && let Some(short) = arg.get_short()
            && token == format!("-{short}")
        {
            return Some(token.to_owned());
        }
        if arg.get_id() == name {
            return Some(
                arg.get_long()
                    .map(|long| format!("--{long}"))
                    .unwrap_or_else(|| name.to_owned()),
            );
        }
    }
    None
}

fn known_args(error: &clap::Error, kind: ContextKind, command: &Command) -> Vec<String> {
    let mut names = Vec::new();
    for raw in context_strings(error, kind) {
        if let Some(name) = known_arg(command, &raw)
            && !names.contains(&name)
        {
            names.push(name);
        }
    }
    names
}

fn list(names: &[String]) -> String {
    names
        .iter()
        .map(|name| format!("`{name}`"))
        .collect::<Vec<_>>()
        .join(" and ")
}

pub(super) fn parse_failure(error: &clap::Error, command: &Command) -> Failure {
    // Raw clap errors can contain credentials or note text. Name only values
    // from the registered command tree and never echo user input.
    match error.kind() {
        ErrorKind::MissingSubcommand | ErrorKind::DisplayHelpOnMissingArgumentOrSubcommand => {
            Failure::input("A subcommand is required.")
        }
        ErrorKind::InvalidSubcommand => {
            if let Some(name) = suggestion(error, command) {
                return Failure::input(format!("Unknown command. Did you mean `{name}`?"));
            }
            Failure::input("Unknown command.")
        }
        ErrorKind::UnknownArgument => {
            if let Some(flag) = context_string(error, ContextKind::SuggestedArg) {
                return Failure::input(format!("Unknown argument. Did you mean `{flag}`?"));
            }
            Failure::input("Unknown argument.")
        }
        ErrorKind::MissingRequiredArgument => {
            let args = known_args(error, ContextKind::InvalidArg, command);
            if args.is_empty() {
                Failure::input("A required argument is missing.")
            } else {
                Failure::input(format!("Missing required argument: {}.", list(&args)))
            }
        }
        ErrorKind::InvalidValue | ErrorKind::ValueValidation => {
            let args = known_args(error, ContextKind::InvalidArg, command);
            if args.is_empty() {
                Failure::input("Invalid argument value.")
            } else {
                Failure::input(format!("Invalid value for {}.", list(&args)))
            }
        }
        ErrorKind::ArgumentConflict => {
            let mut args = known_args(error, ContextKind::InvalidArg, command);
            for prior in known_args(error, ContextKind::PriorArg, command) {
                if !args.contains(&prior) {
                    args.push(prior);
                }
            }
            if args.len() >= 2 {
                Failure::input(format!("{} cannot be used together.", list(&args)))
            } else {
                Failure::input("Conflicting arguments or flags.")
            }
        }
        ErrorKind::TooManyValues | ErrorKind::TooFewValues | ErrorKind::WrongNumberOfValues => {
            let args = known_args(error, ContextKind::InvalidArg, command);
            if let [arg] = args.as_slice() {
                Failure::input(format!("`{arg}` received the wrong number of values."))
            } else {
                Failure::input("An argument received the wrong number of values.")
            }
        }
        _ => Failure::input("Invalid flags, values, or argument combination."),
    }
}

pub(super) fn input_error(failure: impl FnOnce(&Command) -> Failure) -> ExitCode {
    // Partial parsing is only for diagnostics after a strict failure. Never
    // dispatch from it, even if a prefix would form a valid command.
    let mut root = Cli::command();
    root.build();
    let matches = Cli::command().ignore_errors(true).try_get_matches();
    let command = match &matches {
        Ok(matches) => help_target(&root, matches),
        Err(_) => &root,
    };
    let mut error = failure(command);
    let path = command.get_bin_name().unwrap_or("tormie");
    error.next_action = format!("Run `{path} --help` for usage.");
    if io::stderr().is_terminal() && !env::args_os().any(|word| word == "--json") {
        let _ = writeln!(
            io::stderr().lock(),
            "error: {}\n\n$ {path} --help",
            error.message
        );
        return ExitCode::from(error.exit);
    }
    emit_json(error)
}

pub(super) fn emit_json(error: Failure) -> ExitCode {
    let exit = ExitCode::from(error.exit);
    let diagnostic = json!({"schema_version": 1, "error": error});
    let mut out = io::stderr().lock();
    let _ = serde_json::to_writer(&mut out, &diagnostic);
    let _ = writeln!(&mut out);
    exit
}
