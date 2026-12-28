//! Local reference for shell commands. No credentials, request sender or
//! process launcher belong here. Filter text never becomes a message.
use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};

use super::control::search_key;

pub(super) struct Recipe {
    pub topic: &'static str,
    pub shell: &'static str,
    pub purpose: &'static str,
}

const RECIPES: &[Recipe] = &[
    Recipe {
        topic: "Notes",
        shell: "tormie notes list --limit 5",
        purpose: "Read five recent notes in the verified workspace.",
    },
    Recipe {
        topic: "Search",
        shell: "tormie search --query walks --limit 5",
        purpose: "Find original sources and exact read references.",
    },
    Recipe {
        topic: "Memory",
        shell: "tormie memory list",
        purpose: "Browse curated interpretations and their revisions.",
    },
    Recipe {
        topic: "Spaces",
        shell: "tormie space list --limit 5",
        purpose: "List private pages with a separate Pages read grant.",
    },
    Recipe {
        topic: "Agent workspace",
        shell: "tormie agent workspace context",
        purpose: "Read the approved context with a recipient grant.",
    },
    Recipe {
        topic: "Capture preview",
        shell: "tormie add --dry-run 'Synthetic walk'",
        purpose: "Validate an original locally without saving it.",
    },
    Recipe {
        topic: "Library recall",
        shell: "tormie schema library recall",
        purpose: "Inspect question and search terms for evidence retrieval.",
    },
    Recipe {
        topic: "Source context",
        shell: "tormie schema context build",
        purpose: "Inspect the fields for selecting exact source references.",
    },
    Recipe {
        topic: "Attachments",
        shell: "tormie schema attachments list",
        purpose: "Look up the fields for a versioned attachment list.",
    },
    Recipe {
        topic: "Workspace access",
        shell: "tormie agent status",
        purpose: "Check the selected account and granted permissions.",
    },
    Recipe {
        topic: "Chat access",
        shell: "tormie auth status --access chat",
        purpose: "Inspect the separate chat grant on this Mac.",
    },
    Recipe {
        topic: "Agent commands",
        shell: "tormie agent guide --compact",
        purpose: "List CLI commands, effects and required permissions.",
    },
    Recipe {
        topic: "MCP",
        shell: "tormie mcp config",
        purpose: "Inspect the launch command for a local MCP host.",
    },
    Recipe {
        topic: "Installation",
        shell: "tormie doctor --json",
        purpose: "Check the selected CLI version and PATH offline.",
    },
];

#[derive(Default)]
pub(super) struct Guide {
    pub query: String,
    pub selected: usize,
}

impl Guide {
    pub fn open(query: &str) -> Self {
        Self {
            query: query.chars().take(96).collect(),
            selected: 0,
        }
    }

    pub fn matches(&self) -> impl Iterator<Item = &'static Recipe> {
        let query = search_key(&self.query);
        RECIPES.iter().filter(move |item| {
            let fields = [item.topic, item.shell, item.purpose]
                .join(" ")
                .to_ascii_lowercase();
            query.split_whitespace().all(|word| fields.contains(word))
        })
    }

    pub fn edit(&mut self, key: KeyEvent) {
        match key.code {
            KeyCode::Up | KeyCode::PageUp => self.selected = self.selected.saturating_sub(1),
            KeyCode::Down | KeyCode::PageDown => {
                let last = self.matches().count().saturating_sub(1);
                self.selected = (self.selected + 1).min(last);
            }
            KeyCode::Backspace => {
                self.query.pop();
                self.selected = 0;
            }
            KeyCode::Char('u') if key.modifiers == KeyModifiers::CONTROL => {
                self.query.clear();
                self.selected = 0;
            }
            KeyCode::Char(ch)
                if !ch.is_control()
                    && key.modifiers.difference(KeyModifiers::SHIFT).is_empty()
                    && self.query.chars().count() < 96 =>
            {
                self.query.push(ch);
                self.selected = 0;
            }
            _ => {}
        }
    }
}
