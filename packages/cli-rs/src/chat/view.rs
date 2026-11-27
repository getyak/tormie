use ratatui::Frame;
use ratatui::layout::{Constraint, Layout};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{Block, Paragraph, Wrap};

use super::service::{Message, Run};
use super::{App, SendState};

impl App {
    pub(super) fn render(&mut self, frame: &mut Frame<'_>) {
        let area = frame.area();
        if area.height < 11 || area.width < 30 {
            frame.render_widget(
                Paragraph::new("Resize the terminal to use Tormie Chat."),
                area,
            );
            return;
        }
        let [header, history, composer, footer] = Layout::vertical([
            Constraint::Length(2),
            Constraint::Min(1),
            Constraint::Length(5),
            Constraint::Length(2),
        ])
        .areas(area);

        let conversation = self
            .snapshot
            .as_ref()
            .and_then(|state| state.conversation.as_ref());
        let title = conversation
            .and_then(|conversation| conversation.title.as_deref())
            .unwrap_or(if conversation.is_some() {
                "Conversation"
            } else {
                "New conversation"
            });
        let account = self
            .snapshot
            .as_ref()
            .and_then(|state| state.account.as_deref());
        let detail = match (account, conversation) {
            (Some(account), Some(conversation)) => format!("{account}  ·  {}", conversation.id),
            (Some(account), None) => account.to_owned(),
            _ => "Connecting to your Tormie workspace".into(),
        };
        frame.render_widget(
            Paragraph::new(Text::from(vec![
                Line::from(vec![
                    Span::styled("Tormie Agent", title_style()),
                    Span::raw("  ·  "),
                    Span::raw(clean_inline(title)),
                ]),
                Line::styled(clean_inline(&detail), muted()),
            ])),
            header,
        );

        let mut lines = Vec::new();
        if let Some(state) = &self.snapshot {
            if state.older {
                lines.push(Line::styled(
                    "Page Up at the top loads earlier messages.",
                    muted(),
                ));
                lines.push(Line::default());
            }
            for message in &state.messages {
                append_message(&mut lines, message);
            }
            if let Some(run) = state
                .run
                .as_ref()
                .filter(|run| run.active() && !run.partial_text.is_empty())
            {
                lines.push(Line::styled("Tormie · replying", title_style()));
                append_text(&mut lines, &run.partial_text);
            }
        }
        if lines.is_empty() {
            let hint = if self.snapshot.is_some() {
                "Start the conversation below."
            } else {
                "Loading the conversation…"
            };
            lines.push(Line::styled(hint, muted()));
        }
        let transcript = Paragraph::new(lines).wrap(Wrap { trim: false });
        self.end_top = transcript
            .line_count(history.width)
            .saturating_sub(usize::from(history.height))
            .min(usize::from(u16::MAX)) as u16;
        self.visible_top = self.scroll.unwrap_or(self.end_top).min(self.end_top);
        self.page_size = history.height.saturating_sub(1).max(1);
        frame.render_widget(transcript.scroll((self.visible_top, 0)), history);

        let draft_block = Block::bordered()
            .title(" Message ")
            .border_style(Style::default().fg(Color::Cyan));
        let inside = draft_block.inner(composer);
        let (left, right) = self.draft.text.split_at(self.draft.cursor);
        let (left, right) = (clean_text(left), clean_text(right));
        let caret_line = Paragraph::new(format!("{left} "))
            .wrap(Wrap { trim: false })
            .line_count(inside.width)
            .saturating_sub(1);
        let draft_lines = composer_lines(&left, &right);
        let draft_offset = caret_line
            .saturating_add(1)
            .saturating_sub(usize::from(inside.height))
            .min(usize::from(u16::MAX)) as u16;
        frame.render_widget(
            Paragraph::new(draft_lines)
                .block(draft_block)
                .wrap(Wrap { trim: false })
                .scroll((draft_offset, 0)),
            composer,
        );

        let status = self.notice.clone().unwrap_or_else(|| self.run_status());
        frame.render_widget(
            Paragraph::new(vec![
                Line::raw(clean_inline(&status)),
                Line::styled("Enter send  ·  Ctrl+J newline  ·  PgUp/PgDn history  ·  F5 refresh  ·  Ctrl+C exit", muted()),
            ]),
            footer,
        );
    }

    fn run_status(&self) -> String {
        if matches!(self.send, SendState::Sending(_)) {
            return "Sending to Tormie…".into();
        }
        let run = self.snapshot.as_ref().and_then(|state| state.run.as_ref());
        match run.map(|run| run.status.as_str()) {
            Some("pending") => "Message saved. Waiting for Tormie…".into(),
            Some("running") if !self.draft.text.is_empty() => {
                "Tormie is replying. Your draft is ready for the next turn.".into()
            }
            Some("running") => "Tormie is replying…".into(),
            Some("awaiting_approval") => "Waiting for approval in Tormie.".into(),
            Some("waiting_for_agent") => "Waiting for the conversation’s Agent…".into(),
            Some("complete") => "Reply saved.".into(),
            Some("failed") => failed_run(run.unwrap()),
            Some("cancelled") => "Run cancelled. The message remains in the conversation.".into(),
            Some(status) => format!("Run status: {status}"),
            None if self.snapshot.is_none() => "Connecting…".into(),
            None => "Ready".into(),
        }
    }
}

fn failed_run(run: &Run) -> String {
    let code = run
        .error
        .as_ref()
        .and_then(|error| error.get("code"))
        .and_then(|value| value.as_str());
    match code {
        Some(code) => format!("The Agent run failed ({code}). The message was saved."),
        None => "The Agent run failed. The message was saved.".into(),
    }
}

fn append_message(lines: &mut Vec<Line<'static>>, message: &Message) {
    let (label, style) = match message.role.as_str() {
        "user" => ("You", Style::default().add_modifier(Modifier::BOLD)),
        "assistant" => (
            message.agent_name.as_deref().unwrap_or("Tormie"),
            title_style(),
        ),
        _ => ("Message", muted()),
    };
    lines.push(Line::styled(clean_inline(label), style));
    if let Some(text) = message.text.as_deref().filter(|text| !text.is_empty()) {
        append_text(lines, text);
    } else {
        lines.push(Line::styled("Message text unavailable.", muted()));
    }
    for (label, sources) in [
        (
            "Sources",
            if message
                .citation_sources
                .as_ref()
                .is_some_and(|sources| !sources.is_empty())
            {
                &message.citation_sources
            } else {
                &message.sources
            },
        ),
        ("Prior context", &message.history_sources),
        ("Memory", &message.memory_sources),
    ] {
        let references: Vec<_> = sources
            .iter()
            .flatten()
            .filter_map(|source| {
                let id = source.get("record_id")?.as_str()?;
                let version = source.get("version")?.as_u64()?;
                let reference = match source.get("coordinate").and_then(|value| value.as_str()) {
                    Some(layer) => format!("{id} v{version} ({layer})"),
                    None => format!("{id} v{version}"),
                };
                Some(reference)
            })
            .take(20)
            .collect();
        if !references.is_empty() {
            lines.push(Line::styled(
                clean_inline(&format!("{label} · {}", references.join(" · "))),
                muted(),
            ));
        }
    }
    lines.push(Line::default());
}

fn append_text(lines: &mut Vec<Line<'static>>, text: &str) {
    let text = clean_text(text);
    lines.extend(text.split('\n').map(|line| Line::raw(line.to_owned())));
}

fn composer_lines(left: &str, right: &str) -> Vec<Line<'static>> {
    let mut lines: Vec<_> = left
        .split('\n')
        .map(|line| Line::raw(line.to_owned()))
        .collect();
    let mut following = right.split('\n');
    let first = following.next().unwrap_or("");
    let first_end = first.chars().next().map_or(0, char::len_utf8);
    let caret = if first_end == 0 {
        " "
    } else {
        &first[..first_end]
    };
    let line = lines.last_mut().expect("split always returns one line");
    line.spans.push(Span::styled(
        caret.to_owned(),
        Style::default().add_modifier(Modifier::REVERSED),
    ));
    line.spans.push(Span::raw(first[first_end..].to_owned()));
    lines.extend(following.map(|line| Line::raw(line.to_owned())));
    lines
}

pub(super) fn clean_text(text: &str) -> String {
    let mut cleaned = String::with_capacity(text.len());
    for character in text.chars() {
        match character {
            '\n' => cleaned.push('\n'),
            '\t' => cleaned.push_str("    "),
            character if character.is_control() => continue,
            _ => cleaned.push(character),
        }
    }
    cleaned
}

fn clean_inline(text: &str) -> String {
    clean_text(text).replace('\n', " ")
}

fn title_style() -> Style {
    Style::default()
        .fg(Color::Cyan)
        .add_modifier(Modifier::BOLD)
}

fn muted() -> Style {
    Style::default().add_modifier(Modifier::DIM)
}
