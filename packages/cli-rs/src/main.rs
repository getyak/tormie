mod api;
mod auth;
mod batch;
mod chat;
mod cli;
mod data_tools;
mod error;
mod knowledge;
mod mac_account;
mod note_input;
mod note_read;
mod operations;

fn main() -> std::process::ExitCode {
    cli::run()
}
