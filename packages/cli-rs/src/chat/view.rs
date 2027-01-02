use ratatui::Frame;
use ratatui::buffer::Buffer;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Clear, Paragraph, Widget};
use ratatui_textarea::{CursorMove, TextArea, WrapMode};

use super::reply::{self, Body};
use super::service::{Message, Run, Snapshot};
use super::{App, Draft, SendState, commands, control::Panel};

#[cfg(test)]
#[path = "view_acceptance.rs"]
mod acceptance_tests;

#[cfg(test)]
#[path = "run_status_acceptance.rs"]
mod run_status_tests;

#[derive(Clone, Copy)]
struct Palette {
    color: bool,
}

impl Palette {
    fn from_env() -> Self {
        Self::from_no_color(std::env::var_os("NO_COLOR"))
    }

    fn from_no_color(value: Option<std::ffi::OsString>) -> Self {
        let disabled = value.is_some_and(|value| !value.is_empty());
        Self { color: !disabled }
    }

    #[cfg(test)]
    fn plain() -> Self {
        Self { color: false }
    }

    fn accent(self) -> Style {
        let style = Style::default().add_modifier(Modifier::BOLD);
        if self.color { style.fg(Color::Cyan) } else { style }
    }

    fn selected(self, selected: bool) -> Style {
        if selected {
            self.accent().add_modifier(Modifier::REVERSED)
        } else {
            Style::default()
        }
    }
}

impl App {
    pub(super) fn render(&mut self, frame: &mut Frame<'_>) {
        self.render_with(frame, Palette::from_env());
    }

    fn render_with(&mut self, frame: &mut Frame<'_>, palette: Palette) {
        let area = frame.area();
        if area.height < 11 || area.width < 30 {
            frame.render_widget(
                Paragraph::new("Resize the terminal to use Tormie Chat."),
                area,
            );
            return;
        }
        if let Some(Panel::Guide(guide)) = &self.controls.panel {
            render_guide_with(frame, area, guide, palette);
            return;
        }
        let content = Rect::new(
            area.x.saturating_add(1),
            area.y,
            area.width.saturating_sub(2),
            area.height,
        );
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
        let max_footer_rows = usize::from(area.height.saturating_sub(5).clamp(1, 4));
        let mut footer_rows = status_rows(&status, content.width, max_footer_rows);
        if footer_rows.len() == 1 && let Some(hint) = self.footer_hint() {
            if let Some(row) = footer_rows.last_mut() {
                let width = usize::from(content.width);
                let used = row.width();
                let hint_width = Span::raw(hint).width();
                if used + 2 + hint_width <= width {
                    let padding = width - used - hint_width;
                    let mut spans = row.spans.clone();
                    spans.push(Span::raw(" ".repeat(padding)));
                    spans.push(Span::styled(hint, muted()));
                    let style = row.style;
                    *row = Line::from(spans).style(style);
                }
            }
        }
        let footer_height = footer_rows.len() as u16;
        let text_width = content.width.saturating_sub(2).max(1);
        let max_composer = (area.height / 3).clamp(3, 10).min(
            area.height
                .saturating_sub(1 + 1 + footer_height + 3)
                .max(1),
        );
        let composer_height = draft_height(&self.draft, text_width, max_composer).max(1);
        let [header_area, history_area, rule_area, composer_area, footer_area] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Min(1),
            Constraint::Length(1),
            Constraint::Length(composer_height),
            Constraint::Length(footer_height),
        ])
        .areas(content);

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
        let mode = self
            .snapshot
            .as_ref()
            .map(|state| state.mode)
            .unwrap_or_default();
        let mode_label = if self.message_only {
            "Message only"
        } else {
            match mode {
                super::service::Mode::Standard => "Agent",
                super::service::Mode::ScopedReadTools => "Read tools",
                super::service::Mode::InteractiveTools => "Tools",
                super::service::Mode::MessageOnly => "Message only",
            }
        };
        render_header(frame, header_area, title, mode_label, palette);

        let previous_width = self.transcript.width;
        let previous_len = self.transcript.len();
        let anchor = if previous_width != 0
            && previous_width != history_area.width
            && self.scroll.is_some()
        {
            self.transcript
                .resize_anchor(self.scroll.unwrap_or(0), previous_len)
        } else {
            None
        };
        self.transcript
            .prepare(self.snapshot.as_ref(), &self.send, history_area.width);
        self.end_top = self
            .transcript
            .len()
            .saturating_sub(usize::from(history_area.height));
        if let Some(anchor) = anchor {
            if let Some(index) = self.transcript.find_anchor(&anchor) {
                self.scroll = Some(index.saturating_sub(anchor.offset).min(self.end_top));
            }
        }
        self.visible_top = self.scroll.unwrap_or(self.end_top).min(self.end_top);
        let scrolled = self.scroll.is_some_and(|top| top < self.end_top);
        self.page_size = usize::from(history_area.height.saturating_sub(1).max(1));
        let visible: Vec<_> = self
            .transcript
            .lines()
            .skip(self.visible_top)
            .take(usize::from(history_area.height))
            .cloned()
            .collect();
        frame.render_widget(Paragraph::new(visible), history_area);

        frame.render_widget(
            Paragraph::new(rule_line(usize::from(content.width), scrolled)),
            rule_area,
        );
        frame.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled("›", palette.accent()),
                Span::raw(" "),
            ])),
            Rect::new(content.x, composer_area.y, content.width.min(2), 1),
        );
        let textarea_area = Rect::new(
            content.x.saturating_add(2),
            composer_area.y,
            content.width.saturating_sub(2),
            composer_height,
        );
        frame.render_widget(&self.draft.0, textarea_area);
        if textarea_area.width > 0 && textarea_area.height > 0 {
            // TextArea paints the cursor cell itself. Find that cell so the hardware
            // cursor follows the same grapheme widths for CJK and emoji clusters.
            let mut cursor_cell = None;
            'rows: for y in textarea_area.y..textarea_area.bottom() {
                for x in textarea_area.x..textarea_area.right() {
                    if frame.buffer_mut()[(x, y)]
                        .modifier
                        .contains(Modifier::REVERSED)
                    {
                        cursor_cell = Some((x, y));
                        break 'rows;
                    }
                }
            }
            let (scroll_row, _) = self.draft.0.scroll_offset();
            let screen = self.draft.0.screen_cursor();
            let visible_row = screen.row.saturating_sub(scroll_row as usize);
            let fallback = (visible_row < usize::from(textarea_area.height)).then(|| {
                let x = textarea_area.x.saturating_add(
                    (screen.col as u16).min(textarea_area.width.saturating_sub(1)),
                );
                let y = textarea_area.y.saturating_add(visible_row as u16);
                (x, y)
            });
            if cursor_cell.is_none()
                && let Some((x, y)) = fallback
            {
                // A glyph may end exactly at the right edge, clipping TextArea's own
                // cursor cell. Keep the cursor visible on the last editable cell.
                if let Some(cell) = frame.buffer_mut().cell_mut((x, y)) {
                    cell.modifier.insert(Modifier::REVERSED | Modifier::BOLD);
                }
                cursor_cell = Some((x, y));
            }
            if let Some((x, y)) = cursor_cell.or(fallback) {
                frame.set_cursor_position((x, y));
            }
        }
        self.render_controls(frame, history_area, palette);
        frame.render_widget(Paragraph::new(footer_rows), footer_area);
    }

    fn footer_hint(&self) -> Option<&'static str> {
        let quiet = self.notice.is_none()
            && !self.access_expired
            && self.snapshot.is_some()
            && matches!(self.send, SendState::Ready)
            && !self.active_run()
            && self.deferred_draft.is_none();
        if !quiet {
            return None;
        }
        Some(if self.draft.is_empty() {
            "/ commands · F1 guide"
        } else {
            "Enter send"
        })
    }

    fn render_controls(&self, frame: &mut Frame<'_>, history: Rect, palette: Palette) {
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
                .map(|(index, spec)| command_line(spec, index == selected, palette))
                .collect();
            let popup = Rect::new(
                history.x,
                history.bottom() - height,
                history.width.min(83),
                height,
            );
            render_panel(frame, popup, " Commands · ↑↓ move · Tab complete ", rows, palette);
            return;
        };

        let (title, rows) = match panel {
            Panel::Guide(_) => return,
            Panel::Help(offset) => (
                " Commands · ↑↓ scroll · Esc close ",
                commands::COMMANDS
                    .iter()
                    .skip(*offset)
                    .map(|spec| command_line(spec, false, palette))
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
                use super::service::{CapabilityState, Mode};
                use serde_json::Value;

                fn source_reference(source: &Value) -> Option<String> {
                    let id = source.get("record_id")?.as_str()?;
                    let version = source.get("version")?.as_u64()?;
                    Some(
                        match source.get("coordinate").and_then(Value::as_str) {
                            Some(layer) => format!("{id} v{version} ({layer})"),
                            None => format!("{id} v{version}"),
                        },
                    )
                }

                fn push_source_rows(
                    rows: &mut Vec<Line<'static>>,
                    label: &str,
                    sources: Option<&[Value]>,
                    redacted: bool,
                    empty_text: &str,
                ) {
                    if redacted {
                        rows.push(Line::raw(format!("{label}  Hidden for this grant")));
                        return;
                    }
                    let Some(sources) = sources else {
                        rows.push(Line::raw(format!("{label}  Not reported in this reply.")));
                        return;
                    };
                    if sources.is_empty() {
                        rows.push(Line::raw(format!("{label}  {empty_text}")));
                        return;
                    }
                    let refs: Vec<_> = sources.iter().filter_map(source_reference).collect();
                    if refs.is_empty() {
                        rows.push(Line::raw(format!(
                            "{label}  Source details unavailable in this response."
                        )));
                        return;
                    }
                    let shown = refs.len().min(3);
                    for (index, reference) in refs.iter().take(shown).enumerate() {
                        let prefix = if index == 0 {
                            format!("{label}  ")
                        } else {
                            " ".repeat(label.chars().count() + 2)
                        };
                        rows.push(Line::raw(format!("{prefix}{reference}")));
                    }
                    if refs.len() > shown {
                        rows.push(Line::raw(format!(
                            "{} +{} more",
                            " ".repeat(label.chars().count() + 2),
                            refs.len() - shown
                        )));
                    }
                }

                let mut rows = vec![Line::raw(self.run_status())];
                let state = self.snapshot.as_ref();
                let mode = state.map(|state| state.mode).unwrap_or_default();
                let caps = state.map(|state| &state.capabilities);
                let mode_label = match mode {
                    Mode::Standard => match caps {
                        Some(caps) if caps.interactive_session => {
                            "Standard conversation · interactive session · tools off"
                        }
                        Some(_) => "Standard conversation · scoped grant · tools off",
                        None => "Standard conversation · tools off",
                    },
                    Mode::ScopedReadTools => "Scoped read tools (--tools) · Tormie reads only",
                    Mode::InteractiveTools => "Interactive tools (--tools) · signed-in session",
                    Mode::MessageOnly => "Message only (--message-only)",
                };
                rows.push(Line::raw(format!("Mode  {mode_label}")));
                let request = match mode {
                    Mode::Standard => "POST /messages · no X-Tormie-Chat-Tools header",
                    Mode::ScopedReadTools => "POST /agent/run · X-Tormie-Chat-Tools: read",
                    Mode::InteractiveTools => "POST /agent/run · X-Tormie-Chat-Tools: 1",
                    Mode::MessageOnly => "POST /messages/message-only",
                };
                rows.push(Line::raw(format!("Request  {request}")));
                let reads = match mode {
                    Mode::Standard => "Conversation history · tools off (use --tools to opt in)",
                    Mode::ScopedReadTools => {
                        "Only permitted Tormie notes, history, Library/Memory when granted"
                    }
                    Mode::InteractiveTools => {
                        "Agent and grant-permitted tools · approvals in Tormie Web/Mac"
                    }
                    Mode::MessageOnly => "This message only · no earlier history or tools",
                };
                rows.push(Line::raw(format!("Reads  {reads}")));
                match mode {
                    Mode::Standard => {
                        if caps.is_some_and(|caps| caps.interactive_session) {
                            let state =
                                caps.map_or(CapabilityState::Unknown, |caps| caps.chat_tools);
                            if state == CapabilityState::Advertised {
                                rows.push(Line::raw(
                                    "Tools  chat_tools advertised · reopen with --tools to opt in",
                                ));
                            } else {
                                rows.push(Line::raw(format!(
                                    "Tools  chat_tools {} · --tools unavailable",
                                    state.label()
                                )));
                            }
                        } else {
                            let capability = caps.map_or(CapabilityState::Unknown, |caps| {
                                caps.terminal_read_tools
                            });
                            let missing: &[String] =
                                caps.map_or(&[], |caps| caps.missing_read_scopes.as_slice());
                            if missing.is_empty() && capability == CapabilityState::Advertised {
                                rows.push(Line::raw(
                                    "Tools  terminal_read_tools advertised · read scopes ready · --tools opt-in",
                                ));
                            } else if missing.is_empty() {
                                rows.push(Line::raw(format!(
                                    "Tools  terminal_read_tools {} · read scopes ready",
                                    capability.label()
                                )));
                            } else {
                                rows.push(Line::raw(format!(
                                    "Tools  terminal_read_tools {} · missing {}",
                                    capability.label(),
                                    missing.join(",")
                                )));
                            }
                        }
                    }
                    Mode::ScopedReadTools => {
                        let capability = caps.map_or(CapabilityState::Unknown, |caps| {
                            caps.terminal_read_tools
                        });
                        let missing: &[String] =
                            caps.map_or(&[], |caps| caps.missing_read_scopes.as_slice());
                        if missing.is_empty() {
                            rows.push(Line::raw(format!(
                                "Tools  terminal_read_tools {} · read scopes ready",
                                capability.label()
                            )));
                        } else {
                            rows.push(Line::raw(format!(
                                "Tools  terminal_read_tools {} · missing {}",
                                capability.label(),
                                missing.join(",")
                            )));
                        }
                    }
                    Mode::InteractiveTools => {
                        let chat = caps.map_or(CapabilityState::Unknown, |caps| caps.chat_tools);
                        let questions =
                            caps.map_or(CapabilityState::Unknown, |caps| caps.dsh_interactions);
                        rows.push(Line::raw(format!(
                            "Tools  chat_tools {} · dsh_interactions {}",
                            chat.label(),
                            questions.label()
                        )));
                    }
                    Mode::MessageOnly => {
                        let capability = caps.map_or(CapabilityState::Unknown, |caps| {
                            caps.message_only_chat
                        });
                        rows.push(Line::raw(format!(
                            "Tools  message_only_chat {} · history and tools off",
                            capability.label()
                        )));
                    }
                }
                let external = match mode {
                    Mode::Standard => {
                        "Notion/others off; continue in signed-in Tormie Web/Mac with tools"
                    }
                    Mode::ScopedReadTools => {
                        "Tormie reads only · Notion/others off; use signed-in Tormie Web/Mac"
                    }
                    Mode::InteractiveTools => match caps
                        .map_or(CapabilityState::Unknown, |caps| caps.connections())
                    {
                        CapabilityState::Advertised => {
                            "Agent grants only · Notion not verified · approve in Tormie Web/Mac"
                        }
                        CapabilityState::Unavailable => {
                            "Connections unavailable · Notion not connected · use Tormie Web/Mac"
                        }
                        CapabilityState::Unknown => {
                            "Connections unknown (not advertised) · Notion not connected"
                        }
                    },
                    Mode::MessageOnly => "Tools and Notion/others off",
                };
                rows.push(Line::raw(format!("External  {external}")));
                if let Some(state) = &self.snapshot {
                    match (&state.account, &state.conversation) {
                        (Some(account), Some(conversation)) => rows.push(Line::raw(format!(
                            "Workspace  {}  ·  {}",
                            clean_inline(account),
                            conversation.id
                        ))),
                        (Some(account), None) => {
                            rows.push(Line::raw(format!("Workspace  {}", clean_inline(account))))
                        }
                        (None, Some(conversation)) => rows.push(Line::raw(format!(
                            "Conversation  {}",
                            conversation.id
                        ))),
                        (None, None) => {}
                    }
                    let mut activity = format!("Messages loaded  {}", state.messages.len());
                    if let Some(run) = &state.run {
                        activity.push_str(&format!(
                            "  ·  Run  {}  ·  {}",
                            run.id,
                            clean_inline(&run.status)
                        ));
                    }
                    rows.push(Line::raw(activity));
                    let pending_saved = state.run.as_ref().is_some_and(|run| {
                        run.status == "complete"
                            && run.message_id.is_some_and(|id| {
                                !state.messages.iter().any(|message| message.id == id)
                            })
                    });
                    if pending_saved {
                        rows.push(Line::raw("Latest reply  Loading saved reply…"));
                    } else if let Some(message) = state
                        .messages
                        .iter()
                        .rev()
                        .find(|message| message.role == "assistant")
                    {
                        let label =
                            clean_inline(message.agent_name.as_deref().unwrap_or("Tormie"));
                        rows.push(Line::raw(format!("Latest reply  {label}")));
                        if message.is_withheld() {
                            rows.push(Line::raw(
                                "Basis  Evidence withheld or unavailable; source details are not shown.",
                            ));
                        } else {
                            let original = match message.citation_sources.as_deref() {
                                Some(sources) if !sources.is_empty() => Some(sources),
                                Some(sources) => match message.sources.as_deref() {
                                    Some(base) if !base.is_empty() => Some(base),
                                    _ => Some(sources),
                                },
                                None => message.sources.as_deref(),
                            };
                            push_source_rows(
                                &mut rows,
                                "Original",
                                original,
                                message.citation_sources_redacted,
                                "No sources cited in this saved reply.",
                            );
                            push_source_rows(
                                &mut rows,
                                "History",
                                message.history_sources.as_deref(),
                                message.history_sources_redacted,
                                "None in this reply.",
                            );
                            push_source_rows(
                                &mut rows,
                                "Memory",
                                message.memory_sources.as_deref(),
                                message.memory_sources_redacted,
                                "None in this reply.",
                            );
                            let visible = |sources: Option<&[Value]>, redacted: bool| {
                                !redacted
                                    && sources.is_some_and(|sources| {
                                        sources.iter().any(|source| {
                                            source_reference(source).is_some()
                                        })
                                    })
                            };
                            if visible(original, message.citation_sources_redacted)
                                || visible(
                                    message.history_sources.as_deref(),
                                    message.history_sources_redacted,
                                )
                                || visible(
                                    message.memory_sources.as_deref(),
                                    message.memory_sources_redacted,
                                )
                            {
                                rows.push(Line::raw(
                                    "Version view  tormie read --input-stdin (record_id, version, coordinate)",
                                ));
                            }
                        }
                    } else {
                        rows.push(Line::raw("Latest reply  No saved Agent reply in view."));
                    }
                }
                (" Status · Esc close ", rows)
            }
            Panel::Sessions(picker) => {
                let mut rows = vec![Line::styled(
                    format!("Find  {}", clean_inline(&picker.query)),
                    palette.accent(),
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
                        selection_style(index == picker.selected, palette),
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
        render_panel(frame, history, title, rows, palette);
    }

    fn run_status(&self) -> String {
        if matches!(self.send, SendState::Sending(_)) {
            return "Sending to Tormie… F5 checks the receipt if stalled.".into();
        }
        if matches!(self.send, SendState::Retry(_)) {
            return match self.receipt {
                super::ReceiptState::Missing => {
                    "Not saved. Press F6 to retry the same message.".into()
                }
                super::ReceiptState::Unknown => {
                    "Send unconfirmed. Press F6 to check the receipt; F5 refreshes.".into()
                }
            };
        }
        if self.busy != super::BusyKind::Idle {
            return match (self.busy, self.deferred_draft.is_some(), self.draft.is_empty()) {
                (super::BusyKind::Remote, true, _) => {
                    "Another device is replying. Drafts kept; F6 swaps the held one.".into()
                }
                (super::BusyKind::Remote, false, true) => {
                    "Another device is replying. Press Enter when it finishes.".into()
                }
                (super::BusyKind::Remote, false, false) => {
                    "Another device is replying. Draft kept; press Enter when it finishes.".into()
                }
                (_, true, _) => {
                    "A reply is still running. Drafts kept; F6 swaps the held one.".into()
                }
                (_, false, true) => {
                    "A reply is still running. Press Enter after it finishes.".into()
                }
                (_, false, false) => {
                    "A reply is still running. Draft kept; press Enter after it finishes.".into()
                }
            };
        }
        if self.deferred_draft.is_some() {
            return if self.draft.is_empty() {
                "Another draft is held. Press F6 to switch drafts.".into()
            } else {
                "Draft ready. F6 swaps to the other held draft.".into()
            };
        }
        let run = self.snapshot.as_ref().and_then(|state| state.run.as_ref());
        let active = run.is_some_and(Run::active);
        if active && self.poll == super::PollState::Interrupted {
            return "Reply status interrupted. Press F5 to check the run; your draft is kept.".into();
        }
        if active && self.poll == super::PollState::Reconnecting {
            return "Reconnecting to the reply status. Press F5 to check now.".into();
        }
        match run.map(|run| run.status.as_str()) {
            Some("pending") if !self.draft.is_empty() => {
                "Message saved. Waiting for Tormie… Your draft is kept.".into()
            }
            Some("pending") => "Message saved. Waiting for Tormie…".into(),
            Some("running") if !self.draft.is_empty() => {
                "Tormie is replying. Your draft is ready for the next turn.".into()
            }
            Some("running") => "Tormie is replying…".into(),
            Some("awaiting_approval") if !self.draft.is_empty() => {
                "Waiting for approval in Tormie. Your draft is kept.".into()
            }
            Some("awaiting_approval") => "Waiting for approval in Tormie.".into(),
            Some("waiting_for_agent") if !self.draft.is_empty() => {
                "Waiting for the conversation’s Agent… Your draft is kept.".into()
            }
            Some("waiting_for_agent") => "Waiting for the conversation’s Agent…".into(),
            Some("complete") if !self.draft.is_empty() => {
                "Reply saved. Your draft is ready to send.".into()
            }
            Some("complete") => "Reply saved.".into(),
            Some("failed") => {
                let run = run.unwrap();
                let code = run
                    .error
                    .as_ref()
                    .and_then(|error| error.get("code"))
                    .and_then(|value| value.as_str());
                match code {
                    Some("tool_outcome_uncertain") => {
                        "A tool result is unknown. Check the service before retrying.".into()
                    }
                    Some("tool_evidence_withheld") => {
                        "A tool result was withheld. Check the service receipt before retrying.".into()
                    }
                    Some("remote_outcome_uncertain") => {
                        "The Mac Agent result is unknown. Check the service before retrying.".into()
                    }
                    _ => failed_run(run),
                }
            }
            Some("cancelled") => "Run cancelled. The message remains in the conversation.".into(),
            Some(status) => format!("Run status: {status}"),
            None if self.snapshot.is_none() => "Connecting…".into(),
            None => "Ready".into(),
        }
    }
}

#[cfg(test)]
fn render_guide(frame: &mut Frame<'_>, area: Rect, guide: &super::guide::Guide) {
    render_guide_with(frame, area, guide, Palette::from_env());
}

fn render_guide_with(
    frame: &mut Frame<'_>,
    area: Rect,
    guide: &super::guide::Guide,
    palette: Palette,
) {
    let matches: Vec<_> = guide.matches().collect();
    let mut rows = vec![
        Line::styled(
            format!("Filter  {}", clean_inline(&guide.query)),
            palette.accent(),
        ),
        Line::styled("Type to filter · ↑↓ browse", muted()),
    ];
    if let Some(entry) = matches.get(guide.selected) {
        let details = wrap(
            vec![
                Line::raw(entry.purpose),
                Line::styled(entry.shell, palette.accent()),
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
                selection_style(i == guide.selected, palette),
            ));
        }
        rows.extend(details);
    } else {
        rows.push(Line::raw("No match. Ctrl+U clears."));
    }
    rows.push(Line::styled("Example only · use a shell", muted()));
    render_panel(frame, area, " CLI guide · Esc close ", rows, palette);
}

fn render_panel(
    frame: &mut Frame<'_>,
    area: Rect,
    title: &'static str,
    rows: Vec<Line<'_>>,
    palette: Palette,
) {
    frame.render_widget(Clear, area);
    frame.render_widget(
        Paragraph::new(rows).block(Block::bordered().title(title).border_style(palette.accent())),
        area,
    );
}

fn command_line(spec: &commands::Spec, selected: bool, palette: Palette) -> Line<'static> {
    let usage = format!("/{} {}", spec.name, spec.arguments);
    Line::styled(
        format!("{:18}{}", usage.trim_end(), spec.description),
        selection_style(selected, palette),
    )
}

fn selection_style(selected: bool, palette: Palette) -> Style {
    palette.selected(selected)
}

fn rule_line(width: usize, scrolled: bool) -> Line<'static> {
    if scrolled && width >= 36 {
        let label = " PgDn newer · Ctrl+End latest ";
        let label_width = Span::raw(label).width();
        if label_width + 2 <= width {
            let left = (width - label_width) / 2;
            let right = width - label_width - left;
            return Line::from(vec![
                Span::styled("─".repeat(left), muted()),
                Span::styled(label, muted()),
                Span::styled("─".repeat(right), muted()),
            ]);
        }
    }
    Line::styled("─".repeat(width), muted())
}

fn anchor_text(line: &Line<'_>) -> String {
    let text = line.to_string();
    let trimmed = text.trim();
    let mut out = String::new();
    let mut width = 0;
    for grapheme in Span::raw(trimmed).styled_graphemes(Style::default()) {
        let size = Span::raw(grapheme.symbol).width();
        if width + size > 12 {
            break;
        }
        out.push_str(grapheme.symbol);
        width += size;
    }
    out.trim().to_owned()
}

fn status_rows(status: &str, width: u16, max_rows: usize) -> Vec<Line<'static>> {
    let cleaned = clean_inline(status);
    let width = width.max(1);
    let wrapped = wrap(vec![Line::raw(cleaned)], width);
    if wrapped.len() <= max_rows {
        return wrapped;
    }
    if max_rows <= 1 {
        let last = wrapped.last().map(ToString::to_string).unwrap_or_default();
        return vec![Line::raw(truncate_width(&last, usize::from(width)))];
    }
    // Keep the opening context and the final two rows so an action at the end
    // of a long notice survives the footer cap.
    let keep_tail = 2.min(max_rows);
    let keep_head = max_rows.saturating_sub(keep_tail);
    let tail_start = wrapped.len().saturating_sub(keep_tail);
    let mut rows: Vec<Line<'static>> = wrapped.iter().take(keep_head).cloned().collect();
    rows.extend(wrapped.iter().skip(tail_start).cloned());
    rows
}

fn truncate_width(text: &str, max: usize) -> String {
    if Span::raw(text).width() <= max {
        return text.to_owned();
    }
    if max == 0 {
        return String::new();
    }
    let limit = max.saturating_sub(1);
    let mut out = String::new();
    let mut used = 0;
    for grapheme in Span::raw(text).styled_graphemes(Style::default()) {
        let width = Span::raw(grapheme.symbol).width();
        if used + width > limit {
            break;
        }
        out.push_str(grapheme.symbol);
        used += width;
    }
    out.push('…');
    out
}

fn render_header(
    frame: &mut Frame<'_>,
    area: Rect,
    title: &str,
    mode: &str,
    palette: Palette,
) {
    if area.width == 0 || area.height == 0 {
        return;
    }
    let total = usize::from(area.width);
    let mode_width = Span::raw(mode).width();
    let left_limit = total.saturating_sub(mode_width.saturating_add(2));
    let prefix = "Tormie";
    let separator = " · ";
    let fixed = Span::raw(prefix).width() + Span::raw(separator).width();
    let title = truncate_width(&clean_inline(title), left_limit.saturating_sub(fixed));
    let mut spans = vec![
        Span::styled(prefix, palette.accent()),
        Span::styled(separator, muted()),
        Span::raw(title),
    ];
    let used: usize = spans.iter().map(Span::width).sum();
    let padding = total.saturating_sub(used + mode_width);
    if padding >= 2 {
        spans.push(Span::raw(" ".repeat(padding)));
        spans.push(Span::styled(mode, muted()));
    }
    frame.render_widget(Paragraph::new(Line::from(spans)), area);
}

fn draft_height(draft: &Draft, width: u16, max_height: u16) -> u16 {
    let max_height = max_height.max(1);
    let width = width.max(1);
    let mut probe = TextArea::from(draft.0.lines().iter().cloned());
    probe.set_tab_length(draft.0.tab_length());
    probe.set_wrap_mode(WrapMode::WordOrGlyph);
    probe.set_cursor_line_style(Style::default());
    probe.set_cursor_style(Style::default());
    probe.move_cursor(CursorMove::Bottom);
    probe.move_cursor(CursorMove::End);
    let area = Rect::new(0, 0, width, max_height);
    let mut buffer = Buffer::empty(area);
    probe.render(area, &mut buffer);
    if probe.scroll_offset().0 > 0 {
        return max_height;
    }
    ((probe.screen_cursor().row as u16).saturating_add(1)).clamp(1, max_height)
}

#[derive(Default)]
pub(super) struct Transcript {
    width: u16,
    history: Option<Vec<Line<'static>>>,
    tail: Option<Vec<Line<'static>>>,
}

struct ResizeAnchor {
    text: String,
    offset: usize,
    old_top: usize,
    old_len: usize,
}

impl Transcript {
    pub fn invalidate_history(&mut self) {
        self.history = None;
        self.invalidate_tail();
    }

    pub fn invalidate_tail(&mut self) {
        self.tail = None;
    }

    fn resize_anchor(&self, top: usize, old_len: usize) -> Option<ResizeAnchor> {
        let mut offset = 0;
        for line in self.lines().skip(top) {
            let text = anchor_text(line);
            if !text.is_empty() {
                return Some(ResizeAnchor {
                    text,
                    offset,
                    old_top: top,
                    old_len,
                });
            }
            offset += 1;
            if offset > 64 {
                break;
            }
        }
        None
    }

    fn find_anchor(&self, anchor: &ResizeAnchor) -> Option<usize> {
        let new_len = self.len();
        if new_len == 0 {
            return None;
        }
        let estimated = if anchor.old_len > 1 {
            anchor
                .old_top
                .saturating_mul(new_len)
                .saturating_div(anchor.old_len)
        } else {
            0
        }
        .min(new_len - 1);
        let mut best: Option<(usize, usize)> = None;
        for (index, line) in self.lines().enumerate() {
            if line.to_string().contains(&anchor.text) {
                let distance = index.abs_diff(estimated);
                if best.is_none_or(|(_, current)| distance < current) {
                    best = Some((index, distance));
                }
            }
        }
        best.map(|(index, _)| index)
            .or_else(|| Some(estimated.saturating_add(anchor.offset).min(new_len - 1)))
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
                if let Some(run) = state.run.as_ref()
                    && let Some(partial) = run.visible_partial_text()
                {
                    let unreconciled = run.status == "complete"
                        && run.message_id.is_some_and(|id| {
                            !state.messages.iter().any(|message| message.id == id)
                        });
                    if run.active() || unreconciled {
                        append_text(&mut lines, partial);
                        lines.push(Line::default());
                    }
                }
                if let Some(run) = &state.run {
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
                            lines.push(Line::styled(clean_inline(&q.question), strong()));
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
                        "Sending…"
                    } else {
                        "Send unconfirmed"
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
    match message.role.as_str() {
        "user" => {}
        "assistant" => {
            if let Some(name) = message
                .agent_name
                .as_deref()
                .map(clean_inline)
                .filter(|name| !name.is_empty() && name != "Tormie")
            {
                lines.push(Line::styled(name, muted()));
            }
        }
        _ => lines.push(Line::styled("Message", muted())),
    }
    match reply::message_body(message) {
        Body::Text(text) if message.role == "user" => {
            // Keep the marker and question in one span, including at narrow widths.
            append_text(lines, &format!("› {text}"));
        }
        Body::Text(text) => append_text(lines, text),
        Body::Withheld => {
            lines.push(Line::styled(reply::withheld_line(&message.role), muted()));
            lines.push(Line::default());
            return;
        }
        Body::Empty => lines.push(Line::styled(reply::empty_line(&message.role), muted())),
    }
    if !message.is_withheld() {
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
                    let reference = match source.get("coordinate").and_then(|value| value.as_str())
                    {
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

fn strong() -> Style {
    Style::default().add_modifier(Modifier::BOLD)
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

    #[test]
    fn withheld_saved_reply_says_saved_and_where_without_leaking_a_cached_body() {
        let withheld_id = Uuid::new_v4();
        let snapshot = Snapshot {
            messages: vec![
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "role": "user", "status": "complete",
                    "text": "Synthetic question."
                }))
                .unwrap(),
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "role": "assistant", "status": "complete",
                    "text": "SYNTHETIC_OLDER_REPLY"
                }))
                .unwrap(),
                serde_json::from_value(json!({
                    "id": withheld_id, "role": "assistant", "status": "complete",
                    "text": "SYNTHETIC_SECRET_BODY", "evidence_state": "unavailable",
                    "evidence_withheld": true,
                    "sources": [{"record_id": "SYNTHETIC_STALE_SOURCE", "version": 1}]
                }))
                .unwrap(),
            ],
            run: Some(
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "status": "running", "agent_name": "Tormie",
                    "partial_text": "SYNTHETIC_CACHED_PARTIAL", "evidence_withheld": true
                }))
                .unwrap(),
            ),
            ..Snapshot::default()
        };
        let mut transcript = Transcript::default();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 200);
        let rendered: Vec<_> = transcript.lines().map(ToString::to_string).collect();
        let text = rendered.join("\n");
        assert!(text.contains(
            "Reply saved. This terminal doesn't have permission to show its text. Open the conversation in Tormie to read it."
        ), "{text}");
        assert_eq!(rendered.iter().filter(|line| line.contains("SYNTHETIC_OLDER_REPLY")).count(), 1);
        assert!(!text.contains("SYNTHETIC_SECRET_BODY"), "{text}");
        assert!(!text.contains("SYNTHETIC_STALE_SOURCE"), "{text}");
        assert!(text.contains("› Synthetic question."), "{text}");
        assert!(!text.contains("SYNTHETIC_CACHED_PARTIAL"), "{text}");
        assert!(!text.contains("Message text unavailable."), "{text}");
    }

    #[test]
    fn truly_empty_and_user_withheld_messages_have_distinct_copy() {
        let snapshot = Snapshot {
            messages: vec![
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "role": "assistant", "status": "complete", "text": ""
                }))
                .unwrap(),
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "role": "user", "status": "complete",
                    "text": "SYNTHETIC_HIDDEN_QUESTION", "evidence_withheld": true
                }))
                .unwrap(),
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "role": "assistant", "status": "complete",
                    "text": "SYNTHETIC_REAL_ANSWER"
                }))
                .unwrap(),
            ],
            ..Snapshot::default()
        };
        let mut transcript = Transcript::default();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 200);
        let text = transcript
            .lines()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        assert!(text.contains("This reply was saved without text."), "{text}");
        assert!(text.contains(
            "Message saved. This terminal doesn't have permission to show its text. Open the conversation in Tormie to read it."
        ), "{text}");
        assert!(text.contains("SYNTHETIC_REAL_ANSWER"), "{text}");
        assert!(!text.contains("SYNTHETIC_HIDDEN_QUESTION"), "{text}");
        assert!(!text.contains("Message text unavailable."), "{text}");
    }

    #[test]
    fn withheld_partial_text_is_not_rendered_for_unreconciled_completed_runs() {
        let missing_id = Uuid::new_v4();
        let snapshot = Snapshot {
            run: Some(
                serde_json::from_value(json!({
                    "id": Uuid::new_v4(), "status": "complete", "message_id": missing_id,
                    "agent_name": "Tormie", "partial_text": "SYNTHETIC_CACHED_PARTIAL",
                    "evidence_withheld": true
                }))
                .unwrap(),
            ),
            ..Snapshot::default()
        };
        let mut transcript = Transcript::default();
        transcript.prepare(Some(&snapshot), &SendState::Ready, 200);
        let text = transcript
            .lines()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        assert!(!text.contains("SYNTHETIC_CACHED_PARTIAL"), "{text}");
    }
}

#[cfg(test)]
mod status_tests {
    use super::*;
    use crate::chat::control::Panel;
    use crate::chat::service::{
        Capabilities, CapabilityState, Conversation, Message, Mode, Run, Snapshot,
    };
    use ratatui::{Terminal, backend::TestBackend};
    use serde_json::{Value, json};
    use uuid::Uuid;

    fn render_app(app: &mut App, width: u16, height: u16) -> String {
        let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
        let screen = terminal.draw(|frame| app.render(frame)).unwrap();
        let width = usize::from(width);
        screen
            .buffer
            .content()
            .chunks(width)
            .map(|row| {
                row.iter()
                    .map(|cell| cell.symbol())
                    .collect::<String>()
                    .trim_end()
                    .to_owned()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn render_status(snapshot: Snapshot, width: u16, height: u16) -> String {
        let mut app = App {
            snapshot: Some(snapshot),
            ..App::default()
        };
        app.controls.panel = Some(Panel::Status);
        render_app(&mut app, width, height)
    }

    fn parse_message(value: Value) -> Message {
        serde_json::from_value(value).unwrap()
    }

    fn snapshot(mode: Mode, capabilities: Capabilities, messages: Vec<Message>) -> Snapshot {
        Snapshot {
            account: Some("synthetic@example.invalid".into()),
            conversation: Some(Conversation {
                id: Uuid::parse_str("20000000-0000-4000-8000-000000000001").unwrap(),
                title: None,
            }),
            messages,
            mode,
            capabilities,
            ..Snapshot::default()
        }
    }

    fn scoped_capabilities() -> Capabilities {
        Capabilities {
            terminal_read_tools: CapabilityState::Advertised,
            message_only_chat: CapabilityState::Advertised,
            ..Capabilities::default()
        }
    }

    #[test]
    fn status_explains_scoped_reads_and_separates_answer_source_layers() {
        let original = "10000000-0000-4000-8000-000000000001";
        let history = "10000000-0000-4000-8000-000000000002";
        let memory = "10000000-0000-4000-8000-000000000003";
        let answer = parse_message(json!({
            "id": Uuid::new_v4(),
            "role": "assistant",
            "agent_name": "Tormie",
            "text": "Synthetic answer.",
            "citation_sources": [
                {"record_id": original, "version": 2, "coordinate": "original_text"},
                {"record_id": "10000000-0000-4000-8000-000000000004", "version": 5, "coordinate": "original_text"}
            ],
            "history_sources": [{"record_id": history, "version": 1}],
            "memory_sources": [{"record_id": memory, "version": 4, "coordinate": "derived_transcript"}]
        }));
        let text = render_status(
            snapshot(Mode::ScopedReadTools, scoped_capabilities(), vec![answer]),
            100,
            34,
        );
        for expected in [
            "Scoped read tools (--tools) · Tormie reads only",
            "POST /agent/run · X-Tormie-Chat-Tools: read",
            "Only permitted Tormie notes, history, Library/Memory when granted",
            "terminal_read_tools advertised",
            "Tormie reads only · Notion/others off; use signed-in Tormie Web/Mac",
            "Latest reply  Tormie",
            "Original  10000000-0000-4000-8000-000000000001 v2 (original_text)",
            "10000000-0000-4000-8000-000000000004 v5 (original_text)",
            "History  10000000-0000-4000-8000-000000000002 v1",
            "Memory  10000000-0000-4000-8000-000000000003 v4 (derived_transcript)",
            "Version view  tormie read --input-stdin (record_id, version, coordinate)",
        ] {
            assert!(text.contains(expected), "missing {expected:?} in:\n{text}");
        }
        assert!(!text.contains("No sources cited"), "{text}");
        assert!(text.contains("Mode  Scoped read tools"), "{text}");

        let compact = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "text": "Synthetic answer.",
                    "citation_sources": [{"record_id": original, "version": 2, "coordinate": "original_text"}]
                }))],
            ),
            80,
            24,
        );
        assert!(compact.contains("Version view  tormie read --input-stdin"), "{compact}");
    }

    #[test]
    fn status_distinguishes_interactive_message_only_and_unknown_capabilities() {
        let interactive = render_status(
            snapshot(
                Mode::InteractiveTools,
                Capabilities {
                    interactive_session: true,
                    chat_tools: CapabilityState::Advertised,
                    dsh_interactions: CapabilityState::Advertised,
                    shared_connections: CapabilityState::Advertised,
                    mcp_connections: CapabilityState::Advertised,
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            30,
        );
        for expected in [
            "Interactive tools (--tools) · signed-in session",
            "POST /agent/run · X-Tormie-Chat-Tools: 1",
            "chat_tools advertised · dsh_interactions advertised",
            "Agent grants only · Notion not verified · approve in Tormie Web/Mac",
        ] {
            assert!(interactive.contains(expected), "missing {expected:?} in:\n{interactive}");
        }

        let message_only = render_status(
            snapshot(
                Mode::MessageOnly,
                Capabilities {
                    message_only_chat: CapabilityState::Advertised,
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            30,
        );
        for expected in [
            "Message only (--message-only)",
            "POST /messages/message-only",
            "message_only_chat advertised · history and tools off",
            "This message only · no earlier history or tools",
            "Tools and Notion/others off",
        ] {
            assert!(message_only.contains(expected), "missing {expected:?} in:\n{message_only}");
        }

        let unknown = render_status(
            snapshot(
                Mode::Standard,
                Capabilities {
                    interactive_session: true,
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            30,
        );
        for expected in [
            "Standard conversation · interactive session · tools off",
            "POST /messages · no X-Tormie-Chat-Tools header",
            "chat_tools unknown (not advertised) · --tools unavailable",
            "Notion/others off; continue in signed-in Tormie Web/Mac with tools",
        ] {
            assert!(unknown.contains(expected), "missing {expected:?} in:\n{unknown}");
        }
        assert!(!unknown.contains("chat_tools advertised"), "{unknown}");

        let scoped_unknown = render_status(
            snapshot(
                Mode::Standard,
                Capabilities {
                    terminal_read_tools: CapabilityState::Unknown,
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            30,
        );
        assert!(
            scoped_unknown.contains("terminal_read_tools unknown (not advertised)"),
            "{scoped_unknown}"
        );
        assert!(!scoped_unknown.contains("--tools opt-in"), "{scoped_unknown}");

        let scoped_missing = render_status(
            snapshot(
                Mode::Standard,
                Capabilities {
                    terminal_read_tools: CapabilityState::Advertised,
                    missing_read_scopes: vec!["records:read".into()],
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            30,
        );
        assert!(
            scoped_missing.contains(
                "terminal_read_tools advertised · missing records:read"
            ),
            "{scoped_missing}"
        );
        assert!(!scoped_missing.contains("read scopes ready"), "{scoped_missing}");

        let unknown_connections = render_status(
            snapshot(
                Mode::InteractiveTools,
                Capabilities {
                    interactive_session: true,
                    chat_tools: CapabilityState::Advertised,
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            30,
        );
        assert!(
            unknown_connections.contains(
                "Connections unknown (not advertised) · Notion not connected"
            ),
            "{unknown_connections}"
        );
        assert!(!unknown_connections.contains("Agent grants only"), "{unknown_connections}");
    }

    #[test]
    fn status_distinguishes_no_sources_redacted_layers_and_withheld_evidence() {
        let no_sources = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "agent_name": "Tormie",
                    "text": "Synthetic answer without citations.",
                    "citation_sources": [],
                    "sources": [],
                    "history_sources": [],
                    "memory_sources": []
                }))],
            ),
            100,
            34,
        );
        assert!(no_sources.contains("No sources cited in this saved reply."), "{no_sources}");
        assert!(no_sources.contains("History  None in this reply."), "{no_sources}");
        assert!(no_sources.contains("Memory  None in this reply."), "{no_sources}");
        assert!(!no_sources.contains("withheld"), "{no_sources}");
        assert!(!no_sources.contains("Hidden for this grant"), "{no_sources}");
        assert!(!no_sources.contains("tormie read --input-stdin"), "{no_sources}");

        let not_reported = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "text": "Synthetic answer."
                }))],
            ),
            100,
            34,
        );
        assert!(not_reported.contains("Original  Not reported in this reply."), "{not_reported}");
        assert!(not_reported.contains("History  Not reported in this reply."), "{not_reported}");

        let secret_original = "10000000-0000-4000-8000-000000000011";
        let secret_history = "10000000-0000-4000-8000-000000000012";
        let secret_memory = "10000000-0000-4000-8000-000000000013";
        let withheld = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "agent_name": "Tormie",
                    "text": "",
                    "evidence_withheld": true,
                    "evidence_state": "unavailable",
                    "citation_sources": [{"record_id": secret_original, "version": 1}],
                    "history_sources": [{"record_id": secret_history, "version": 1}],
                    "memory_sources": [{"record_id": secret_memory, "version": 1}]
                }))],
            ),
            100,
            34,
        );
        assert!(
            withheld.contains(
                "Basis  Evidence withheld or unavailable; source details are not shown."
            ),
            "{withheld}"
        );
        for hidden in [secret_original, secret_history, secret_memory] {
            assert!(!withheld.contains(hidden), "hidden source {hidden} rendered in:\n{withheld}");
        }
        assert!(!withheld.contains("No sources cited"), "{withheld}");
        assert!(!withheld.contains("Hidden for this grant"), "{withheld}");
        assert!(!withheld.contains("tormie read --input-stdin"), "{withheld}");

        let visible_original = "10000000-0000-4000-8000-000000000021";
        let hidden_history = "10000000-0000-4000-8000-000000000022";
        let hidden_memory = "10000000-0000-4000-8000-000000000023";
        let redacted_layers = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "text": "Synthetic answer.",
                    "citation_sources": [{"record_id": visible_original, "version": 3, "coordinate": "original_text"}],
                    "history_sources": [{"record_id": hidden_history, "version": 1}],
                    "history_sources_redacted": true,
                    "memory_sources": [{"record_id": hidden_memory, "version": 2}],
                    "memory_sources_redacted": true
                }))],
            ),
            100,
            34,
        );
        assert!(redacted_layers.contains(visible_original), "{redacted_layers}");
        assert!(redacted_layers.contains("History  Hidden for this grant"), "{redacted_layers}");
        assert!(redacted_layers.contains("Memory  Hidden for this grant"), "{redacted_layers}");
        assert!(!redacted_layers.contains(hidden_history), "{redacted_layers}");
        assert!(!redacted_layers.contains(hidden_memory), "{redacted_layers}");
        assert!(redacted_layers.contains("Version view  tormie read --input-stdin"), "{redacted_layers}");

        let hidden_original = "10000000-0000-4000-8000-000000000031";
        let redacted_original = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "text": "Synthetic answer.",
                    "citation_sources_redacted": true,
                    "sources": [{"record_id": hidden_original, "version": 1}],
                    "history_sources": [],
                    "memory_sources": []
                }))],
            ),
            100,
            34,
        );
        assert!(redacted_original.contains("Original  Hidden for this grant"), "{redacted_original}");
        assert!(!redacted_original.contains(hidden_original), "{redacted_original}");
        assert!(!redacted_original.contains("No sources cited"), "{redacted_original}");
        assert!(!redacted_original.contains("tormie read --input-stdin"), "{redacted_original}");
    }

    #[test]
    fn status_does_not_present_a_stale_reply_while_the_saved_reply_loads() {
        let stale = "10000000-0000-4000-8000-000000000041";
        let pending_id = Uuid::new_v4();
        let run: Run = serde_json::from_value(json!({
            "id": Uuid::new_v4(),
            "status": "complete",
            "message_id": pending_id,
            "partial_text": "Synthetic final text not yet reconciled."
        }))
        .unwrap();
        let mut state = snapshot(
            Mode::ScopedReadTools,
            scoped_capabilities(),
            vec![parse_message(json!({
                "id": Uuid::new_v4(),
                "role": "assistant",
                "text": "Older synthetic answer.",
                "citation_sources": [{"record_id": stale, "version": 1}]
            }))],
        );
        state.run = Some(run);
        let text = render_status(state, 100, 34);
        assert!(text.contains("Latest reply  Loading saved reply…"), "{text}");
        assert!(!text.contains(stale), "{text}");
        assert!(!text.contains("No sources cited"), "{text}");
    }

    #[test]
    fn narrow_guide_keeps_footer_for_new_question_and_mode_entries() {
        use crate::chat::guide::Guide;
        for filter in [
            "question",
            "normal",
            "scoped",
            "interactive",
            "message only",
            "record_id",
            "message history",
            "notion",
        ] {
            let guide = Guide::open(filter);
            let mut terminal = Terminal::new(TestBackend::new(30, 11)).unwrap();
            let screen = terminal
                .draw(|frame| render_guide(frame, frame.area(), &guide))
                .unwrap();
            let text = screen
                .buffer
                .content()
                .iter()
                .map(|cell| cell.symbol())
                .collect::<String>();
            assert!(text.contains("CLI guide"), "{filter}: {text}");
            assert!(text.contains("tormie"), "{filter}: {text}");
            assert!(text.contains("Example only"), "{filter}: {text}");
        }
    }

    #[test]
    fn status_rendered_frames_when_requested() {
        if std::env::var_os("TORMIE_STATUS_FRAMES").is_none() {
            return;
        }
        let original = "10000000-0000-4000-8000-000000000001";
        let history = "10000000-0000-4000-8000-000000000002";
        let memory = "10000000-0000-4000-8000-000000000003";
        let sourced = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "agent_name": "Tormie",
                    "text": "Synthetic answer.",
                    "citation_sources": [{"record_id": original, "version": 2, "coordinate": "original_text"}],
                    "history_sources": [{"record_id": history, "version": 1}],
                    "memory_sources": [{"record_id": memory, "version": 4, "coordinate": "derived_transcript"}]
                }))],
            ),
            100,
            34,
        );
        println!("=== scoped status: query and source basis ===\n{sourced}");
        let none = render_status(
            snapshot(
                Mode::ScopedReadTools,
                scoped_capabilities(),
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "agent_name": "Tormie",
                    "text": "Synthetic answer.",
                    "citation_sources": [],
                    "sources": [],
                    "history_sources": [],
                    "memory_sources": []
                }))],
            ),
            100,
            34,
        );
        println!("=== status: no sources ===\n{none}");
        let hidden = render_status(
            snapshot(
                Mode::InteractiveTools,
                Capabilities {
                    interactive_session: true,
                    chat_tools: CapabilityState::Advertised,
                    dsh_interactions: CapabilityState::Advertised,
                    shared_connections: CapabilityState::Unknown,
                    mcp_connections: CapabilityState::Unknown,
                    ..Capabilities::default()
                },
                vec![parse_message(json!({
                    "id": Uuid::new_v4(),
                    "role": "assistant",
                    "agent_name": "Tormie",
                    "text": "",
                    "evidence_withheld": true,
                    "citation_sources": [{"record_id": original, "version": 1}]
                }))],
            ),
            100,
            34,
        );
        println!("=== status: interactive and hidden sources ===\n{hidden}");
        let message_only = render_status(
            snapshot(
                Mode::MessageOnly,
                Capabilities {
                    message_only_chat: CapabilityState::Advertised,
                    ..Capabilities::default()
                },
                vec![],
            ),
            100,
            34,
        );
        println!("=== status: message only ===\n{message_only}");
        let guide = crate::chat::guide::Guide::open("");
        let mut terminal = Terminal::new(TestBackend::new(80, 24)).unwrap();
        let screen = terminal
            .draw(|frame| render_guide_with(frame, frame.area(), &guide, Palette::plain()))
            .unwrap();
        let text = screen
            .buffer
            .content()
            .chunks(80)
            .map(|row| {
                row.iter()
                    .map(|cell| cell.symbol())
                    .collect::<String>()
                    .trim_end()
                    .to_owned()
            })
            .collect::<Vec<_>>()
            .join("\n");
        println!("=== local guide: start here ===\n{text}");
    }
}
