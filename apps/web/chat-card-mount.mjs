import {renderContact} from './contact-card.mjs';
import {renderTaskCard} from './task-card.mjs';
import {renderCollectionCard} from './collection-card.mjs';
import {renderMemoryCard} from './memory-card.mjs';
import {renderPlaceCard} from './place-card.mjs';
import {renderReminderCard} from './reminder-card.mjs';
import {isCardId} from './card-contract.mjs';

// Declarative registry of assistant conversation cards. Adding a card kind means
// writing a renderer that follows card-contract.mjs and appending one entry
// here; the conversation mounts, reuses and updates it through the same path.
export const CHAT_CARD_KINDS = Object.freeze({
  contact_cards: {
    selector: '.people-card',
    attribute: 'data-contact-id',
    reuse: 'state',
    stamp(panel, card) {
      panel.dataset.contactId = card.id;
      panel.dataset.contactState = card.state;
    },
    render(card, context) {
      return renderContact(card, context.request);
    },
  },
  collection_cards: {
    selector: '.collection-card',
    attribute: 'data-collection-card-id',
    reuse: 'update',
    stamp(panel, card) { panel.dataset.collectionCardId = card.id; },
    render(card, context) {
      let panel;
      panel = renderCollectionCard(card, {
        request: context.request,
        onSource: source => context.openSource(source, panel),
        onUpdate: next => context.patch('collection_cards', next),
      });
      return panel;
    },
  },
  memory_cards: {
    selector: '.memory-card',
    attribute: 'data-memory-card-id',
    reuse: 'update',
    stamp(panel, card) { panel.dataset.memoryCardId = card.id; },
    render(card, context) {
      return renderMemoryCard(card, {
        request: context.request,
        onUpdate: next => context.patch('memory_cards', next),
      });
    },
  },
  place_cards: {
    selector: '.place-card',
    attribute: 'data-place-card-id',
    reuse: 'update',
    stamp(panel, card) { panel.dataset.placeCardId = card.id; },
    render(card, context) {
      return renderPlaceCard(card, {onOpen: source => context.openSource(source)});
    },
  },
  reminder_cards: {
    selector: '.reminder-card',
    attribute: 'data-reminder-card-id',
    reuse: 'keep',
    available: context => Boolean(context.reminders),
    stamp(panel, card) { panel.dataset.reminderCardId = card.id; },
    render(card, context) {
      return renderReminderCard(card, {
        reminders: context.reminders,
        drafts: context.drafts,
        onOpen: source => context.openSource(source),
      });
    },
  },
  schedule_cards: {
    selector: '.task-card',
    attribute: 'data-schedule-id',
    reuse: 'update',
    accept: card => Boolean(card?.rrule),
    stamp(panel, card) { panel.dataset.scheduleId = card.id; },
    render(card, context) {
      return renderTaskCard(card, {
        request: context.request,
        onOpen: context.openTasks,
        onUpdate: next => context.patch('schedule_cards', next),
      });
    },
  },
});

export function mountChatCards(row, retained, message, fields, context) {
  for (const field of fields) {
    const kind = CHAT_CARD_KINDS[field];
    if (!kind) throw new Error('Unknown chat card kind: ' + field);
    const cards = message[field];
    if (!Array.isArray(cards) || (kind.available && !kind.available(context))) continue;
    for (const card of cards) {
      if (!card || typeof card !== 'object' || !isCardId(card.id)) continue;
      if (kind.accept && !kind.accept(card)) continue;
      let panel = retained?.row.querySelector(':scope > ' + kind.selector + '[' + kind.attribute + '="' + CSS.escape(card.id) + '"]');
      if (panel) {
        if (kind.reuse === 'update' && panel.updateCard) panel.updateCard(card);
        else if (kind.reuse === 'state' && panel.dataset.contactState === card.state) { /* keep */ }
        else if (kind.reuse === 'keep') { /* keep */ }
        else panel = null;
      }
      if (!panel) {
        panel = kind.render(card, context);
        if (panel) kind.stamp(panel, card);
      } else if (kind.reuse !== 'keep') {
        kind.stamp(panel, card);
      }
      if (panel) row.append(panel);
    }
  }
}
