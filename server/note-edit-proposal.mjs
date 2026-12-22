export const sameNoteEditTarget = (target, source) => !!target && target.record_id === source.record_id
  && target.version === source.version && source.coordinate === 'original_text';

export function completedNoteEdit(answer, input, sources) {
  const target = input.note_edit_target;
  if (!target || input.note_edit_target_admitted !== true || input.note_grounding_receipt?.state !== 'verified_sources') return null;
  if (!sources.some(source => sameNoteEditTarget(target, source) && source.source_hash === target.source_hash)) return null;
  return input.card_edit_draft?.text ?? noteEditText(answer);
}

export function noteEditText(answer) {
  if (typeof answer !== 'string') return null;
  let fence = null;
  let proposal = null;
  for (const line of answer.split(/\r?\n/u)) {
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      const closes = delimiter && delimiter[1][0] === fence.marker && delimiter[1].length >= fence.length && !delimiter[2].trim();
      if (!closes) {
        fence.proposalLines?.push(line);
        continue;
      }
      if (fence.proposalLines) {
        if (proposal !== null) return null;
        proposal = fence.proposalLines.join('\n');
      }
      fence = null;
      continue;
    }
    if (!delimiter) continue;
    const [, marker, info] = delimiter;
    if (marker[0] === '`' && info.includes('`')) continue;
    // An example nested in a different fenced block cannot become a proposal.
    const isProposal = line.startsWith(marker) && info.trim() === 'tormie-note-edit';
    fence = { marker: marker[0], length: marker.length, proposalLines: isProposal ? [] : null };
  }
  return !fence?.proposalLines && proposal?.trim() ? proposal : null;
}
