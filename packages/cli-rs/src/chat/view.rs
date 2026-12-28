use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{Block, Clear, Paragraph};

use super::service::{Message, Run, Snapshot};
use super::{App, SendState, commands, control::Panel};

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
        if let Some(Panel::Guide(guide)) = &self.controls.panel {
            render_guide(frame, area, guide);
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
            .or_else(|| self.snapshot.as_ref()?.new_title.as_deref())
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
                    Span::raw(if self.message_only {
                        "  ·  Message only  ·  "
                    } else {
                        "  ·  "
                    }),
                    Span::raw(clean_inline(title)),
                ]),
                Line::styled(clean_inline(&detail), muted()),
            ])),
            header,
        );

        self.transcript
            .prepare(self.snapshot.as_ref(), &self.send, history.width);
        self.end_top = self
            .transcript
            .len()
            .saturating_sub(usize::from(history.height));
        self.visible_top = self.scroll.unwrap_or(self.end_top).min(self.end_top);
        self.page_size = usize::from(history.height.saturating_sub(1).max(1));
        let visible: Vec<_> = self
            .transcript
            .lines()
            .skip(self.visible_top)
            .take(usize::from(history.height))
            .cloned()
            .collect();
        frame.render_widget(Paragraph::new(visible), history);
        frame.render_widget(&self.draft.0, composer);
        self.render_controls(frame, history);

        let status = self
            .access_expired
            .then(|| "Session expired. Copy your draft, then reopen chat.".to_owned())
            .or_else(|| self.notice.clone())
            .unwrap_or_else(|| {
                let status = self.run_status();
                match self.waiting_since {
                    Some(since) => format!("{status}  {}s", since.elapsed().as_secs()),
                    None => status,
                }
            });
        frame.render_widget(
            Paragraph::new(vec![
                Line::raw(clean_inline(&status)),
                Line::styled(
                    if self.message_only {
                        "/ commands  ·  F1 guide  ·  Enter send  ·  Ctrl+J newline"
                    } else {
                        "/ commands  ·  F1 guide  ·  Ctrl+P conversations  ·  Enter send  ·  Ctrl+J newline"
                    },
                    muted(),
                ),
            ]),
            footer,
        );
    }

    fn render_controls(&self, frame: &mut Frame<'_>, history: Rect) {
        let Some(panel) = &self.controls.panel else {
            let suggestions = self.command_suggestions();
            if suggestions.is_empty() || history.height < 3 {
                return;
            }
            let height = history.height.min(7).min(suggestions.len() as u16 + 2);
            let size = usize::from(height - 2);
            let selected = self.controls.palette_selection.min(suggestions.len() - 1);
            let start = selected.saturating_sub(size - 1);
            let rows: Vec<_> = suggestions
                .iter()
                .enumerate()
                .skip(start)
                .take(size)
                .map(|(index, spec)| command_line(spec, index == selected))
                .collect();
            let popup = Rect::new(
                history.x,
                history.bottom() - height,
                history.width.min(83),
                height,
            );
            render_panel(frame, popup, " Commands · ↑↓ move · Tab complete ", rows);
            return;
        };

        let (title, rows) = match panel {
            Panel::Guide(_) => return,
            Panel::Help(offset) => (
                " Commands · ↑↓ scroll · Esc close ",
                commands::COMMANDS
                    .iter()
                    .skip(*offset)
                    .map(|spec| command_line(spec, false))
                    .collect(),
            ),
            Panel::Hotkeys => (
                " Shortcuts · Esc close ",
                [
                    "Enter sends. Ctrl+J or Shift+Enter inserts a line break.",
                    "/ shows commands. ↑↓ selects. Tab completes.",
                    "F1 or /library opens local CLI examples. Type to filter.",
                    "Ctrl+P opens conversations. Esc closes a panel.",
                    "PgUp/PgDn scroll history. Ctrl+End jumps to the latest.",
                    "Esc with an empty draft stops the active run.",
                    "F5 refreshes. F6 retries an unconfirmed send or switches held drafts.",
                    "Ctrl+Z undoes an edit. Ctrl+C or Ctrl+D closes chat.",
                    "// sends a leading slash as message text.",
                ]
                .into_iter()
                .map(Line::raw)
                .collect(),
            ),
            Panel::Status => {
                let mut rows = vec![Line::raw(self.run_status())];
                if let Some(state) = &self.snapshot {
                    if let Some(account) = &state.account {
                        rows.push(Line::raw(format!("Workspace  {}", clean_inline(account))));
                    }
                    if let Some(conversation) = &state.conversation {
                        rows.push(Line::raw(format!("Conversation  {}", conversation.id)));
                    }
                    rows.push(Line::raw(format!(
                        "Messages loaded  {}",
                        state.messages.len()
                    )));
                    if let Some(run) = &state.run {
                        rows.push(Line::raw(format!(
                            "Run  {}  ·  {}",
                            run.id,
                            clean_inline(&run.status)
                        )));
                    }
                }
                (" Status · Esc close ", rows)
            }
            Panel::Sessions(picker) => {
                let mut rows = vec![Line::styled(
                    format!("Find  {}", clean_inline(&picker.query)),
                    title_style(),
                )];
                let size = usize::from(history.height.saturating_sub(3));
                let start = picker.selected.saturating_sub(size.saturating_sub(1));
                for (index, row) in picker.matches().enumerate().skip(start).take(size) {
                    let name = clean_inline(row.title.as_deref().unwrap_or("Conversation"));
                    let current = if Some(row.id) == self.conversation_id() {
                        " · current"
                    } else {
                        ""
                    };
                    rows.push(Line::styled(
                        format!("{name}{current}  ·  {}", row.id),
                        selection_style(index == picker.selected),
                    ));
                }
                if rows.len() == 1 {
                    rows.push(Line::styled(
                        if picker.rows.is_none() {
                            "Loading conversations…"
                        } else {
                            "No matching conversations."
                        },
                        muted(),
                    ));
                }
                (" Recent conversations · Enter open · Esc close ", rows)
            }
        };
        render_panel(frame, history, title, rows);
    }

    fn run_status(&self) -> String {
        if matches!(self.send, SendState::Sending(_)) {
            return "Sending to Tormie…".into();
        }
        if matches!(self.send, SendState::Retry(_)) {
            return "Send unconfirmed. Press F6 to retry the same message.".into();
        }
        if self.deferred_draft.is_some() {
            return "Another draft is held. Press F6 to switch drafts.".into();
        }
        let run = self.snapshot.as_ref().and_then(|state| state.run.as_ref());
        match run.map(|run| run.status.as_str()) {
            Some("pending") => "Message saved. Waiting for Tormie…".into(),
            Some("running") if !self.draft.is_empty() => {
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

fn render_guide(frame: &mut Frame<'_>, area: Rect, guide: &super::guide::Guide) {
    let matches: Vec<_> = guide.matches().collect();
    let mut rows = vec![
        Line::styled(
            format!("Filter  {}", clean_inline(&guide.query)),
            title_style(),
        ),
        Line::styled("Type to filter · ↑↓ browse", muted()),
    ];
    if let Some(entry) = matches.get(guide.selected) {
        let details = wrap(
            vec![
                Line::raw(entry.purpose),
                Line::styled(entry.shell, title_style()),
            ],
            area.width.saturating_sub(2),
        );
        let slots = usize::from(area.height)
            .saturating_sub(5 + details.len())
            .max(1);
        let start = guide.selected.saturating_sub(slots - 1);
        for (i, item) in matches.iter().enumerate().skip(start).take(slots) {
            rows.push(Line::styled(
                format!("{}/{}  {}", i + 1, matches.len(), item.topic),
                selection_style(i == guide.selected),
            ));
        }
        rows.extend(details);
    } else {
        rows.push(Line::raw("No match. Ctrl+U clears."));
    }
    rows.push(Line::styled("Example only · use a shell", muted()));
    render_panel(frame, area, " CLI guide · Esc close ", rows);
}

fn render_panel(frame: &mut Frame<'_>, area: Rect, title: &'static str, rows: Vec<Line<'_>>) {
    frame.render_widget(Clear, area);
    frame.render_widget(
        Paragraph::new(rows).block(Block::bordered().title(title).border_style(title_style())),
        area,
    );
}

fn command_line(spec: &commands::Spec, selected: bool) -> Line<'static> {
    let usage = format!("/{} {}", spec.name, spec.arguments);
    Line::styled(
        format!("{:18}{}", usage.trim_end(), spec.description),
        selection_style(selected),
    )
}

fn selection_style(selected: bool) -> Style {
    if selected {
        title_style().add_modifier(Modifier::REVERSED)
    } else {
        Style::default()
    }
}

#[derive(Default)]
pub(super) struct Transcript {
    width: u16,
    history: Option<Vec<Line<'static>>>,
    tail: Option<Vec<Line<'static>>>,
}

impl Transcript {
    pub fn invalidate_history(&mut self) {
        self.history = None;
        self.invalidate_tail();
    }

    pub fn invalidate_tail(&mut self) {
        self.tail = None;
    }

    fn prepare(&mut self, snapshot: Option<&Snapshot>, send: &SendState, width: u16) {
        if self.width != width {
            self.width = width;
            self.invalidate_history();
        }
        self.history.get_or_insert_with(|| {
            let mut lines = Vec::new();
            if let Some(snapshot) = snapshot {
                if snapshot.older {
                    lines.push(Line::styled(
                        "Page Up at the top loads earlier messages.",
                        muted(),
                    ));
                    lines.push(Line::default());
                }
                for message in &snapshot.messages {
                    append_message(&mut lines, message);
                }
            }
            wrap(lines, width)
        });
        self.tail.get_or_insert_with(|| {
            let mut lines = Vec::new();
            if let Some(state) = snapshot {
                if let Some(run) = state
                    .run
                    .as_ref()
                    .filter(|run| !run.partial_text.is_empty())
                {
                    let unreconciled = run.status == "complete"
                        && run.message_id.is_some_and(|id| {
                            !state.messages.iter().any(|message| message.id == id)
                        });
                    if run.active() || unreconciled {
                        let name = clean_inline(run.agent_name.as_deref().unwrap_or("Tormie"));
                        let label = if unreconciled {
                            name
                        } else {
                            format!("{name} · replying")
                        };
                        lines.push(Line::styled(label, title_style()));
                        append_text(&mut lines, &run.partial_text);
                        lines.push(Line::default());
                    }
                }
                if let Some(run) = &state.run {
                    if let Some(engine) = run.metrics["execution_engine"].as_str() {
                        let suffix = if run.metrics["dsh_resumed"] == true {
                            " · resumed"
                        } else {
                            ""
                        };
                        lines.push(Line::styled(
                            format!("Engine · {}{suffix}", clean_inline(engine)),
                            muted(),
                        ));
                    }
                    for todo in &run.todos {
                        append_text(
                            &mut lines,
                            &format!(
                                "{} · {}",
                                clean_inline(&todo.status),
                                clean_inline(&todo.content)
                            ),
                        );
                    }
                    if let Some(batch) = &run.question {
                        for q in &batch.questions {
                            lines.push(Line::styled(clean_inline(&q.question), title_style()));
                            for (i, option) in q.options.iter().enumerate() {
                                append_text(
                                    &mut lines,
                                    &format!("#{} {}", i + 1, clean_inline(option)),
                                );
                            }
                            if q.multiple {
                                lines
                                    .push(Line::styled("Multiple choices allowed (#1,2)", muted()));
                            }
                        }
                        lines.push(Line::styled(
                            "/answer text or #1 · separate replies with | · /skip",
                            muted(),
                        ));
                    }
                }
            }
            match send {
                SendState::Sending(submission) | SendState::Retry(submission) => {
                    let label = if matches!(send, SendState::Sending(_)) {
                        "You · sending"
                    } else {
                        "You · send unconfirmed"
                    };
                    lines.push(Line::styled(label, muted()));
                    append_text(&mut lines, &submission.text);
                    lines.push(Line::default());
                }
                SendState::Ready => {}
            }
            if lines.is_empty() && self.history.as_ref().is_some_and(Vec::is_empty) {
                let hint = if snapshot.is_some() {
                    "Start the conversation below."
                } else {
                    "Loading the conversation…"
                };
                lines.push(Line::styled(hint, muted()));
            }
            wrap(lines, width)
        });
    }

    fn len(&self) -> usize {
        self.history.as_ref().map_or(0, Vec::len) + self.tail.as_ref().map_or(0, Vec::len)
    }

    fn lines(&self) -> impl Iterator<Item = &Line<'static>> {
        self.history
            .iter()
            .flatten()
            .chain(self.tail.iter().flatten())
    }
}

fn wrap(lines: Vec<Line<'static>>, width: u16) -> Vec<Line<'static>> {
    let width = usize::from(width);
    let options = textwrap::Options::new(width).break_words(false);
    let mut wrapped = Vec::new();
    for line in lines {
        if line.width() <= width {
            wrapped.push(line);
            continue;
        }
        // Transcript rows use a single style. Wrap before measuring or drawing the viewport.
        let span = &line.spans[0];
        let style = line.style.patch(span.style);
        for row in textwrap::wrap(&span.content, &options) {
            if Span::raw(row.as_ref()).width() <= width {
                wrapped.push(Line::styled(row.into_owned(), style));
                continue;
            }
            // An unbroken word can exceed the terminal width. Split at the same
            // grapheme boundaries and widths that Ratatui uses to draw it.
            let span = Span::raw(row.as_ref());
            let mut part = String::new();
            let mut columns = 0;
            for grapheme in span.styled_graphemes(style) {
                let size = Span::raw(grapheme.symbol).width();
                if columns + size > width && !part.is_empty() {
                    wrapped.push(Line::styled(std::mem::take(&mut part), style));
                    columns = 0;
                }
                part.push_str(grapheme.symbol);
                columns += size;
            }
            wrapped.push(Line::styled(part, style));
        }
    }
    wrapped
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use uuid::Uuid;

    #[test]
    fn narrow_guide_keeps_the_command_and_local_only_hint_visible() {
        use crate::chat::guide::Guide;
        use ratatui::{Terminal, backend::TestBackend};
        for (width, height) in [(30, 11), (80, 24)] {
            let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
            for filter in [
                "spaces",
                "agent workspace",
                "capture preview",
                "search",
                "memory",
                "library recall",
            ] {
                let guide = Guide::open(filter);
                let screen = terminal
                    .draw(|frame| render_guide(frame, frame.area(), &guide))
                    .unwrap();
                let text = screen
                    .buffer
                    .content()
                    .iter()
                    .map(|cell| cell.symbol())
                    .collect::<String>();
                assert!(text.contains("CLI guide"), "{filter}");
                assert!(text.contains("tormie"), "{filter}");
                assert!(text.contains("Example only"), "{filter} {text}");
            }
        }
    }

    #[test]
    fn completed_run_text_is_visible_before_history_and_replaced_by_the_saved_message() {
        let id = Uuid::new_v4();
        let mut snapshot = Snapshot {
            run: Some(
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "status": "complete",
                    "message_id": id, "partial_text": "VISIBLE REPLY"
                }))
                .unwrap(),
            ),
            ..Snapshot::default()
        };
        let mut transcript = Transcript::default();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 60);
        assert_eq!(
            transcript
                .lines()
                .filter(|line| line.to_string() == "VISIBLE REPLY")
                .count(),
            1
        );
        snapshot.messages.push(
            serde_json::from_value(json!({
                "id": id, "role": "assistant", "text": "VISIBLE REPLY",
                "citation_sources": [{"record_id": "synthetic", "version": 1}]
            }))
            .unwrap(),
        );
        transcript.invalidate_history();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 60);
        assert_eq!(
            transcript
                .lines()
                .filter(|line| line.to_string() == "VISIBLE REPLY")
                .count(),
            1
        );
        assert!(
            transcript
                .lines()
                .any(|line| line.to_string() == "Sources · synthetic v1")
        );
    }

    #[test]
    fn streaming_updates_reuse_wrapped_history_and_resize_reflows_it() {
        let snapshot = Snapshot {
            messages: vec![
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "role": "user",
                    "text": "历史消息包含中文，重复输入时只需要绘制可见部分。"
                }))
                .unwrap(),
            ],
            ..Snapshot::default()
        };
        let mut transcript = Transcript::default();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 60);
        let history = transcript.history.as_ref().unwrap().as_ptr();
        let count = transcript.len();
        transcript.invalidate_tail();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 60);
        assert_eq!(transcript.history.as_ref().unwrap().as_ptr(), history);
        transcript.prepare(Some(&snapshot), &SendState::Ready, 20);
        assert!(transcript.len() > count);
        assert!(transcript.lines().all(|line| line.width() <= 20));
    }

    #[test]
    fn long_words_wrap_without_splitting_emoji_clusters() {
        let text = format!("{}\u{2060}👩‍💻\u{2060}x", "a".repeat(28));
        let rows = wrap(vec![Line::raw(text.clone())], 30);
        assert!(rows.iter().any(|line| line.to_string().contains("👩‍💻")));
        assert!(rows.iter().all(|line| line.width() <= 30));
        assert_eq!(rows.iter().map(Line::to_string).collect::<String>(), text);
    }
}
