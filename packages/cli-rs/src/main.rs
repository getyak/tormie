mod api;
mod auth;
mod batch;
mod cli;
mod error;
mod note_input;
mod note_read;

fn main() -> std::process::ExitCode {
    cli::run()
}
