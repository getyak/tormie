import {startCapabilityBridge} from './capability-bridge.mjs';

export const CODEX_CARD_TOOL_NAMES=Object.freeze(['tormie_notes_search','tormie_notes_read','tormie_notes_on_date','tormie_notes_terms','tormie_notes_related','tormie_groups_preview','tormie_context_build','tormie_collection_save','tormie_notes_list','tormie_eval','tormie_notes_stats','tormie_notes_compare_versions','tormie_notes_words','tormie_notes_word_cards','tormie_notes_word_links']);

// Compatibility entry point for card-only clients; generic invocations use the
// same credential-free transport without widening the historical card allowlist.
export function startCodexCardBridge({tools=[],...options}) {
 const selected=tools.filter(tool=>CODEX_CARD_TOOL_NAMES.includes(tool.name));
 return startCapabilityBridge({...options,connections:[{id:'tormie-cards',tools:selected}]});
}
