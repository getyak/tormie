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

pub(super) fn parse_failure(error: &clap::Error, command: &Command) -> Failure {
    // Raw clap errors can contain credentials or note text.
    let message = match error.kind() {
        ErrorKind::MissingSubcommand | ErrorKind::DisplayHelpOnMissingArgumentOrSubcommand => {
            "A subcommand is required."
        }
        ErrorKind::InvalidSubcommand => {
            if let Some(name) = suggestion(error, command) {
                return Failure::input(format!("Unknown command. Did you mean `{name}`?"));
            }
            "Unknown command."
        }
        ErrorKind::UnknownArgument => {
            if let Some(ContextValue::String(flag)) = error.get(ContextKind::SuggestedArg) {
                return Failure::input(format!("Unknown argument. Did you mean `{flag}`?"));
            }
            "Unknown argument."
        }
        ErrorKind::MissingRequiredArgument => "A required argument is missing.",
        ErrorKind::InvalidValue | ErrorKind::ValueValidation => "Invalid argument value.",
        _ => "Invalid flags, values, or argument combination.",
    };
    Failure::input(message)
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
    let help = command.clone().render_long_help().to_string();
    if io::stderr().is_terminal() && !env::args_os().any(|word| word == "--json") {
        let _ = writeln!(
            io::stderr().lock(),
            "error: {}\n\n$ {path} --help\n{}",
            error.message,
            help.trim_end()
        );
        return ExitCode::from(error.exit);
    }
    error.next_action = format!("Run `{path} --help` for usage.");
    emit_json(error, Some(help))
}

pub(super) fn emit_json(error: Failure, help: Option<String>) -> ExitCode {
    let exit = ExitCode::from(error.exit);
    let mut diagnostic = json!({"error": error});
    if let Some(help) = help {
        diagnostic["error"]["help"] = json!(help);
    }
    let mut out = io::stderr().lock();
    let _ = serde_json::to_writer(&mut out, &diagnostic);
    let _ = writeln!(&mut out);
    exit
}
