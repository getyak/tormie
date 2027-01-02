use super::*;
use crate::chat::service::{Conversation, Mode, Request};
use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use ratatui::{Terminal, backend::TestBackend};
use serde_json::json;
use uuid::Uuid;

fn continuation_snapshot() -> Snapshot {
    Snapshot {
        account: Some("synthetic@example.invalid".into()),
        conversation: Some(Conversation {
            id: Uuid::parse_str("6a2f9cf4-1f4e-4d5a-8d0f-3bb6f2b0c111").unwrap(),
            title: Some("Quiet morning pages".into()),
        }),
        messages: vec![
            serde_json::from_value(json!({
                "id": "11111111-1111-4111-8111-111111111111",
                "role": "user",
                "text": "What did I write about the quiet morning?"
            }))
            .unwrap(),
            serde_json::from_value(json!({
                "id": "22222222-2222-4222-8222-222222222222",
                "role": "assistant",
                "agent_name": "Tormie",
                "text": "You wrote about rain on the window, tea going cold, and leaving the afternoon open. 你今天想从这里接着写吗？🙂",
                "citation_sources": [{"record_id": "note-morning", "version": 2}]
            }))
            .unwrap(),
        ],
        ..Snapshot::default()
    }
}

fn continuation_app(draft: &str) -> App {
    let mut app = App {
        snapshot: Some(continuation_snapshot()),
        ..App::default()
    };
    app.insert(draft);
    app
}

fn frame_lines(terminal: &Terminal<TestBackend>) -> Vec<String> {
    let buffer = terminal.backend().buffer();
    let area = buffer.area;
    let mut lines = Vec::new();
    for y in area.y..area.y + area.height {
        let mut line = String::new();
        let mut x = area.x;
        while x < area.x + area.width {
            let symbol = buffer[(x, y)].symbol();
            line.push_str(symbol);
            let width = Span::raw(symbol).width().max(1) as u16;
            x = x.saturating_add(width);
        }
        lines.push(line.trim_end().to_owned());
    }
    lines
}

fn frame_text(terminal: &Terminal<TestBackend>) -> String {
    frame_lines(terminal).join("\n")
}

fn render_with_palette(
    app: &mut App,
    width: u16,
    height: u16,
    palette: Palette,
) -> Terminal<TestBackend> {
    let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
    terminal
        .draw(|frame| app.render_with(frame, palette))
        .unwrap();
    terminal
}

fn render_app(app: &mut App, width: u16, height: u16) -> Terminal<TestBackend> {
    render_with_palette(app, width, height, Palette { color: true })
}

fn rule_index(lines: &[String]) -> usize {
    lines
        .iter()
        .position(|line| line.trim_start().starts_with('─'))
        .expect("rule line")
}

fn body_rows(terminal: &Terminal<TestBackend>) -> Vec<String> {
    let lines = frame_lines(terminal);
    let rule = rule_index(&lines);
    lines[1..rule].to_vec()
}

fn assert_not_clipped(terminal: &Terminal<TestBackend>, width: u16) {
    let lines = frame_lines(terminal);
    let buffer = terminal.backend().buffer();
    let mut reversed = 0usize;
    for cell in buffer.content() {
        if cell.modifier.contains(Modifier::REVERSED) {
            reversed += 1;
        }
    }
    assert!(reversed >= 1, "cursor cell should be visibly reversed");
    for line in lines {
        assert!(
            Span::raw(&line).width() <= usize::from(width),
            "line exceeds terminal width {width}: {line:?}"
        );
    }
}

#[test]
fn opening_frame_shows_previous_question_answer_and_cursor_with_more_body_rows() {
    for (width, height, expected_body) in [(60u16, 16u16, 12usize), (80, 24, 20), (120, 36, 32)] {
        let mut app = continuation_app("Keep the afternoon open");
        let terminal = render_app(&mut app, width, height);
        let lines = frame_lines(&terminal);
        assert_eq!(lines.len(), usize::from(height));
        let rule = rule_index(&lines);
        assert_eq!(
            rule.saturating_sub(1),
            expected_body,
            "{width}x{height} body rows"
        );
        let body = lines[1..rule].join("\n");
        assert!(body.contains("What did I write about the quiet morning?"), "{body}");
        assert!(body.contains("You wrote about rain on the window"), "{body}");
        assert!(body.contains("你今天想从这里接着写吗？🙂"), "{body}");
        assert!(body.contains("Sources · note-morning v2"), "{body}");

        let header = &lines[0];
        assert!(header.starts_with(" Tormie · Quiet morning pages"), "{header:?}");
        assert!(header.ends_with("Agent"), "{header:?}");
        assert!(!header.contains("6a2f9cf4-1f4e-4d5a-8d0f-3bb6f2b0c111"));
        let all = lines.join("\n");
        assert_eq!(all.matches("Tormie").count(), 1, "{all}");
        assert!(!body.lines().any(|line| line.trim() == "You" || line.trim() == "Tormie"));
        assert!(lines.last().is_some_and(|line| line.starts_with(" Ready")));

        let composer_row = lines
            .iter()
            .position(|line| line.trim_start().starts_with("› Keep the afternoon open"))
            .expect("composer prompt");
        assert_eq!(composer_row, rule + 1);
        let cursor = terminal.backend().cursor_position();
        assert_eq!(cursor.y, composer_row as u16);
        assert_eq!(cursor.x, 3 + Span::raw("Keep the afternoon open").width() as u16);
        let cell = &terminal.backend().buffer()[(cursor.x, cursor.y)];
        assert!(cell.modifier.contains(Modifier::REVERSED));
        assert_not_clipped(&terminal, width);
    }
}

#[test]
fn empty_draft_shows_placeholder_and_cursor_without_a_five_row_message_box() {
    let mut app = continuation_app("");
    let terminal = render_app(&mut app, 60, 16);
    let lines = frame_lines(&terminal);
    let rule = rule_index(&lines);
    assert_eq!(rule.saturating_sub(1), 12);
    assert!(lines[rule + 1].contains("Write a message…"));
    assert!(!lines.join("\n").contains("┌ Message"));
    let cursor = terminal.backend().cursor_position();
    assert_eq!(cursor.y, (rule + 1) as u16);
    assert_eq!(cursor.x, 3);
    assert!(terminal.backend().buffer()[(cursor.x, cursor.y)]
        .modifier
        .contains(Modifier::REVERSED));
}

#[test]
fn draft_grows_with_soft_wrapped_lines_until_the_cap_then_keeps_the_cursor_visible() {
    let mut one = continuation_app("one line");
    let one_terminal = render_app(&mut one, 80, 24);
    let one_rule = rule_index(&frame_lines(&one_terminal));
    assert_eq!(one_rule.saturating_sub(1), 20);

    let mut three = continuation_app("line one\nline two\nline three");
    let three_terminal = render_app(&mut three, 80, 24);
    let three_lines = frame_lines(&three_terminal);
    let three_rule = rule_index(&three_lines);
    assert_eq!(three_rule, one_rule - 2);
    assert_eq!(three_rule.saturating_sub(1), 18);
    assert_eq!(three_lines[three_rule + 1], " › line one");
    assert_eq!(three_lines[three_rule + 2], "   line two");
    assert_eq!(three_lines[three_rule + 3], "   line three");
    let cursor = three_terminal.backend().cursor_position();
    assert!(cursor.y > three_rule as u16 && cursor.y < 23);
    assert!(three_terminal.backend().buffer()[(cursor.x, cursor.y)]
        .modifier
        .contains(Modifier::REVERSED));

    let many = (1..=14)
        .map(|index| format!("line {index:02}"))
        .collect::<Vec<_>>()
        .join("\n");
    let mut twelve = continuation_app(&many);
    let twelve_terminal = render_app(&mut twelve, 80, 24);
    let lines = frame_lines(&twelve_terminal);
    let rule = rule_index(&lines);
    let composer_height = 23 - 1 - rule;
    assert_eq!(composer_height, 8, "composer should stop at one third of the screen");
    assert_eq!(rule.saturating_sub(1), 13);
    let body = lines[1..rule].join("\n");
    assert!(body.contains("You wrote about rain on the window"), "{body}");
    let cursor = twelve_terminal.backend().cursor_position();
    assert!(cursor.y >= (rule + 1) as u16 && cursor.y < 23);
    let visible_text = lines[(rule + 1)..23].join("\n");
    assert!(visible_text.contains("line 14"), "{visible_text}");
    assert!(twelve_terminal.backend().buffer()[(cursor.x, cursor.y)]
        .modifier
        .contains(Modifier::REVERSED));
    assert_not_clipped(&twelve_terminal, 80);

    let long = format!("你好🙂 {} 结尾 👩‍💻", "wrap ".repeat(45));
    let mut pasted = continuation_app(&long);
    let pasted_terminal = render_app(&mut pasted, 60, 16);
    let lines = frame_lines(&pasted_terminal);
    let rule = rule_index(&lines);
    let composer_height = 15 - 1 - rule;
    assert!(composer_height >= 1 && composer_height <= 5);
    assert_eq!(composer_height, 5);
    let visible = lines[(rule + 1)..15].join("\n");
    assert!(visible.contains("你好"), "{visible}");
    assert!(visible.contains("👩‍💻"), "{visible}");
    assert!(visible.contains("结尾"), "{visible}");
    let cursor = pasted_terminal.backend().cursor_position();
    assert!(cursor.y >= (rule + 1) as u16 && cursor.y < 15);
    assert!(pasted_terminal.backend().buffer()[(cursor.x, cursor.y)]
        .modifier
        .contains(Modifier::REVERSED));
    assert_not_clipped(&pasted_terminal, 60);
}

#[test]
fn wrapped_draft_lines_align_on_the_same_text_column() {
    let mut app = continuation_app("A long synthetic sentence that wraps across two rows with 中文和🙂 emoji");
    let terminal = render_app(&mut app, 60, 16);
    let lines = frame_lines(&terminal);
    let rule = rule_index(&lines);
    let composer: Vec<_> = lines[(rule + 1)..15].iter().collect();
    assert!(composer.len() >= 2, "{composer:?}");
    assert!(composer[0].starts_with(" › "));
    for continuation in &composer[1..] {
        assert!(continuation.starts_with("   "), "{continuation:?}");
        assert!(!continuation.starts_with(" ›"));
    }
    assert!(lines[15].starts_with(" Ready"));
    let cursor = terminal.backend().cursor_position();
    assert_eq!(cursor.y, 14);
    assert!(terminal.backend().buffer()[(cursor.x, cursor.y)]
        .modifier
        .contains(Modifier::REVERSED));
}

#[test]
fn long_notice_wraps_in_footer_so_the_next_step_stays_visible() {
    let mut app = continuation_app("Keep the afternoon open");
    app.notice = Some(
        "Could not confirm the send. Press F5 to check the receipt, then F6 retries the same message."
            .into(),
    );
    let terminal = render_app(&mut app, 60, 16);
    let lines = frame_lines(&terminal);
    let footer = lines[lines.len() - 2..].join(" ");
    assert!(footer.contains("Could not confirm the send."), "{footer}");
    assert!(footer.contains("Press F5 to check the receipt"), "{footer}");
    assert!(footer.contains("retries the same message."), "{footer}");
    let rule = rule_index(&lines);
    assert_eq!(rule.saturating_sub(1), 11);
    assert_not_clipped(&terminal, 60);

    let mut short = continuation_app("");
    short.notice = None;
    let terminal = render_app(&mut short, 60, 16);
    let lines = frame_lines(&terminal);
    assert!(lines.last().unwrap().contains("Ready"));
    assert!(lines.last().unwrap().contains("/ commands · F1 guide"));
    let mut typed = continuation_app("Keep the afternoon open");
    typed.notice = None;
    let typed_terminal = render_app(&mut typed, 60, 16);
    assert!(frame_lines(&typed_terminal).last().unwrap().contains("Enter send"));
}

#[test]
fn message_only_and_custom_agent_modes_keep_identity_without_repeating_names() {
    let mut app = continuation_app("");
    app.message_only = true;
    if let Some(snapshot) = app.snapshot.as_mut() {
        snapshot.mode = Mode::MessageOnly;
    }
    let terminal = render_app(&mut app, 60, 16);
    let lines = frame_lines(&terminal);
    assert!(lines[0].starts_with(" Tormie · Quiet morning pages"), "{:?}", lines[0]);
    assert!(lines[0].ends_with("Message only"), "{:?}", lines[0]);

    let mut snapshot = continuation_snapshot();
    snapshot.messages.push(
        serde_json::from_value(json!({
            "id": Uuid::new_v4(),
            "role": "assistant",
            "agent_name": "Synthetic Agent",
            "text": "Custom agent reply."
        }))
        .unwrap(),
    );
    let mut custom = App {
        snapshot: Some(snapshot),
        ..App::default()
    };
    custom.insert("");
    let terminal = render_app(&mut custom, 80, 24);
    let body = body_rows(&terminal).join("\n");
    assert!(body.contains("Synthetic Agent"), "{body}");
    assert!(body.contains("Custom agent reply."), "{body}");
    assert_eq!(frame_text(&terminal).matches("Tormie").count(), 1);
}

#[test]
fn streaming_updates_replace_partial_text_without_engine_noise_or_reading_jump() {
    let mut messages = vec![
        serde_json::from_value(json!({
            "id": Uuid::new_v4(),
            "role": "user",
            "text": "Synthetic streaming question."
        }))
        .unwrap(),
    ];
    for index in 0..12 {
        messages.push(
            serde_json::from_value(json!({
                "id": Uuid::new_v4(),
                "role": "user",
                "text": format!("SYNTHETIC_HISTORY_{index:02} filler words to wrap the reading column naturally.")
            }))
            .unwrap(),
        );
        messages.push(
            serde_json::from_value(json!({
                "id": Uuid::new_v4(),
                "role": "assistant",
                "agent_name": "Tormie",
                "text": format!("Synthetic answer {index:02} 继续写下去 with mixed text and 🙂 emoji.")
            }))
            .unwrap(),
        );
    }
    let mut snapshot = continuation_snapshot();
    snapshot.messages = messages;
    snapshot.run = Some(
        serde_json::from_value(json!({
            "id": Uuid::new_v4(),
            "status": "running",
            "agent_name": "Tormie",
            "partial_text": "Partial 流式回复 with 👩‍💻",
            "metrics": {"execution_engine": "synthetic-engine", "dsh_resumed": true}
        }))
        .unwrap(),
    );
    let mut app = App {
        snapshot: Some(snapshot),
        ..App::default()
    };
    app.insert("next draft");
    let terminal = render_app(&mut app, 80, 24);
    let text = frame_text(&terminal);
    let body = body_rows(&terminal).join("\n");
    assert!(text.contains("Partial 流式回复 with 👩‍💻"), "{text}");
    assert!(!text.contains("Engine"), "{text}");
    assert!(!text.contains("synthetic-engine"), "{text}");
    assert!(!body.contains("Tormie"), "{body}");
    assert!(!body.contains("You ·"), "{body}");
    assert!(text.contains("Tormie is replying"), "{text}");
    app.scroll = Some(0);
    let terminal = render_app(&mut app, 80, 24);
    let visible_top = app.visible_top;
    assert_eq!(app.scroll, Some(0));
    assert!(frame_text(&terminal).contains("PgDn newer · Ctrl+End latest"));
    if let Some(run) = app.snapshot.as_mut().and_then(|snapshot| snapshot.run.as_mut()) {
        run.partial_text.push_str(" and more streamed words");
    }
    app.transcript.invalidate_tail();
    let _ = render_app(&mut app, 80, 24);
    assert_eq!(app.visible_top, visible_top);
    app.scroll = None;
    let terminal = render_app(&mut app, 80, 24);
    assert_eq!(app.visible_top, app.end_top);
    assert!(frame_text(&terminal).contains("and more streamed words"));
}

fn long_history_app() -> App {
    let mut messages = Vec::new();
    for index in 0..15 {
        messages.push(
            serde_json::from_value(json!({
                "id": Uuid::new_v4(),
                "role": "user",
                "text": format!("SYNTHETIC_QUESTION_{index:02} about keeping the afternoon open.")
            }))
            .unwrap(),
        );
        messages.push(
            serde_json::from_value(json!({
                "id": Uuid::new_v4(),
                "role": "assistant",
                "agent_name": "Tormie",
                "text": format!("Synthetic answer {index:02} with enough words to wrap across the reading column and verify scrolling, resizing and reading position. 继续写第 {index} 段。")
            }))
            .unwrap(),
        );
    }
    let mut snapshot = continuation_snapshot();
    snapshot.messages = messages;
    snapshot.older = true;
    App {
        snapshot: Some(snapshot),
        ..App::default()
    }
}

#[test]
fn history_scroll_page_down_and_end_keep_reading_position_and_next_steps() {
    let mut app = long_history_app();
    let terminal = render_app(&mut app, 80, 24);
    let body = body_rows(&terminal).join("\n");
    assert!(body.contains("Synthetic answer 14"), "{body}");
    assert_eq!(app.visible_top, app.end_top);
    assert_eq!(app.page_size, 19);

    app.scroll = Some(0);
    let terminal = render_app(&mut app, 80, 24);
    let body = body_rows(&terminal).join("\n");
    assert!(body.contains("Page Up at the top loads earlier messages."), "{body}");
    assert!(frame_text(&terminal).contains("PgDn newer · Ctrl+End latest"));

    let (requests, _receiver) = std::sync::mpsc::channel::<Request>();
    app.key(
        KeyEvent::new(KeyCode::PageDown, KeyModifiers::NONE),
        &requests,
    )
    .unwrap();
    let terminal = render_app(&mut app, 80, 24);
    assert!(app.visible_top > 0);
    assert_eq!(app.visible_top, app.page_size);
    let body = body_rows(&terminal).join("\n");
    assert!(body.contains("SYNTHETIC_QUESTION_04"), "{body}");
    app.key(
        KeyEvent::new(KeyCode::End, KeyModifiers::CONTROL),
        &requests,
    )
    .unwrap();
    let terminal = render_app(&mut app, 80, 24);
    assert!(app.scroll.is_none());
    assert!(body_rows(&terminal).join("\n").contains("Synthetic answer 14"));
    assert!(!frame_text(&terminal).contains("PgDn newer"));
}

#[test]
fn resizing_while_reading_old_messages_keeps_the_anchor_and_latest_stays_latest() {
    let mut app = long_history_app();
    app.scroll = Some(14);
    let wide = render_app(&mut app, 80, 24);
    let wide_body = body_rows(&wide);
    let anchor = wide_body
        .iter()
        .map(|line| line.trim())
        .find(|line| !line.is_empty())
        .expect("top body line")
        .to_owned();
    let prefix: String = anchor.chars().take(12).collect();
    assert!(!prefix.is_empty());

    let narrow = render_app(&mut app, 60, 16);
    let narrow_body = body_rows(&narrow).join("\n");
    assert!(
        narrow_body.contains(&prefix),
        "resize lost anchor {prefix:?}: {narrow_body}"
    );
    assert_eq!(rule_index(&frame_lines(&narrow)).saturating_sub(1), 12);
    assert!(app.scroll.is_some());
    assert!(frame_text(&narrow).contains("PgDn newer · Ctrl+End latest"));

    let tall = render_app(&mut app, 120, 36);
    assert!(
        body_rows(&tall).join("\n").contains(&prefix),
        "widening lost anchor {prefix:?}"
    );
    assert_eq!(rule_index(&frame_lines(&tall)).saturating_sub(1), 32);
    assert_not_clipped(&tall, 120);

    let mut latest = long_history_app();
    let initial = render_app(&mut latest, 80, 24);
    assert!(body_rows(&initial).join("\n").contains("Synthetic answer 14"));
    let resized = render_app(&mut latest, 60, 16);
    assert!(latest.scroll.is_none());
    let body = body_rows(&resized).join("\n");
    assert!(body.contains("Synthetic answer 14"), "{body}");
    assert!(frame_text(&resized).contains("🙂") || frame_text(&resized).contains("继续写第"));
}

#[test]
fn no_color_mode_uses_only_modifiers_and_keeps_layout_and_cursor() {
    assert!(!Palette::from_no_color(Some("1".into())).color);
    assert!(Palette::from_no_color(Some("".into())).color);
    assert!(Palette::from_no_color(None).color);
    for (width, height) in [(60u16, 16u16), (80, 24), (120, 36)] {
        let mut color_app = continuation_app("Keep the afternoon open");
        let color = render_app(&mut color_app, width, height);
        let mut plain_app = continuation_app("Keep the afternoon open");
        let plain = render_with_palette(&mut plain_app, width, height, Palette::plain());
        assert_eq!(frame_text(&color), frame_text(&plain));
        let plain_buffer = plain.backend().buffer();
        let mut bold = 0;
        let mut dim = 0;
        let mut reversed = 0;
        for cell in plain_buffer.content() {
            assert_eq!(cell.fg, Color::Reset, "no-color fg");
            assert_eq!(cell.bg, Color::Reset, "no-color bg");
            if cell.modifier.contains(Modifier::BOLD) {
                bold += 1;
            }
            if cell.modifier.contains(Modifier::DIM) {
                dim += 1;
            }
            if cell.modifier.contains(Modifier::REVERSED) {
                reversed += 1;
            }
        }
        assert!(bold > 0 && dim > 0 && reversed > 0);
        let color_has_accent = color
            .backend()
            .buffer()
            .content()
            .iter()
            .any(|cell| cell.fg == Color::Cyan);
        assert!(color_has_accent);
        assert_not_clipped(&plain, width);
    }
}


#[test]
fn cursor_stays_visible_when_the_draft_line_fills_the_exact_column_width() {
    let text = "a".repeat(56);
    let mut app = continuation_app(&text);
    let terminal = render_app(&mut app, 60, 16);
    let lines = frame_lines(&terminal);
    let rule = rule_index(&lines);
    assert_eq!(rule.saturating_sub(1), 12);
    assert_eq!(rule + 1, 14);
    let cursor = terminal.backend().cursor_position();
    assert_eq!(cursor.y, 14);
    assert_eq!(cursor.x, 58);
    assert!(terminal.backend().buffer()[(cursor.x, cursor.y)]
        .modifier
        .contains(Modifier::REVERSED));
    assert_not_clipped(&terminal, 60);
}

#[test]
fn very_long_notice_keeps_the_final_next_step_inside_the_capped_footer() {
    let mut app = continuation_app("Keep the afternoon open");
    app.notice = Some(format!(
        "{} Press F6 to retry the same message.",
        "Synthetic temporary failure detail. ".repeat(10)
    ));
    let terminal = render_app(&mut app, 60, 16);
    let lines = frame_lines(&terminal);
    let rule = rule_index(&lines);
    assert_eq!(rule.saturating_sub(1), 9);
    assert_eq!(lines.len(), 16);
    let footer = lines[(rule + 2)..].join(" ");
    let normalized = footer.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        normalized.contains("Press F6 to retry the same message."),
        "{normalized}"
    );
    assert_not_clipped(&terminal, 60);
}

#[test]
fn dump_acceptance_frames() {
    if std::env::var_os("TORMIE_CLI_FRAMES").is_none() {
        return;
    }
    for (width, height) in [(60u16, 16u16), (80, 24), (120, 36)] {
        let mut app = continuation_app("Keep the afternoon open");
        let terminal = render_app(&mut app, width, height);
        println!("=== after {width}x{height} ===");
        println!("{}", frame_text(&terminal));
        let mut plain_app = continuation_app("Keep the afternoon open");
        let plain = render_with_palette(&mut plain_app, width, height, Palette::plain());
        println!("=== after no-color {width}x{height} ===");
        println!("{}", frame_text(&plain));
    }
    let mut error = continuation_app("Keep the afternoon open");
    error.notice = Some(
        "Could not confirm the send. Press F5 to check the receipt, then F6 retries the same message."
            .into(),
    );
    let terminal = render_app(&mut error, 60, 16);
    println!("=== after notice 60x16 ===");
    println!("{}", frame_text(&terminal));
    let mut stream = long_history_app();
    stream.snapshot.as_mut().unwrap().run = Some(
        serde_json::from_value(json!({
            "id": Uuid::new_v4(), "status": "running", "agent_name": "Tormie",
            "partial_text": "Partial 流式回复 with 👩‍💻 and more words",
            "metrics": {"execution_engine": "synthetic-engine"}
        }))
        .unwrap(),
    );
    let terminal = render_app(&mut stream, 80, 24);
    println!("=== after streaming 80x24 ===");
    println!("{}", frame_text(&terminal));
}
