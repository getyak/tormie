const portraits = new Map([
  ['tormie', '/design/assets/tormie/idle.png'],
  ['pi', '/assets/agents/pi.png'],
  ['codex', '/assets/agents/codex.png'],
  ['claude', '/assets/agents/claude.png'],
]);

export function agentPortrait(agent, size = 28) {
  const source = portraits.get(agent.id === 'tormie' ? 'tormie' : agent.kind);
  if (source) {
    const pixels = source === portraits.get('tormie') ? size : Math.round(size * 0.76);
    return `<img class="agent-portrait" src="${source}" width="${pixels}" height="${pixels}" alt="">`;
  }
  const initial = [...(agent.name || '').trim()][0]?.toUpperCase() || 'A';
  return initial.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}

/** Shortcuts can omit ambiguous profiles. The directory keeps each owned ID. */
export function agentShortcuts(contacts, localContacts) {
  const main = contacts.find(agent => agent.id === 'tormie');
  const available = localContacts || contacts.filter(agent => agent.location === 'mac' && ['online', 'busy'].includes(agent.status));
  const candidates = available.filter(agent => agent.kind !== 'tormie' && agent.id !== 'tormie');
  const label = agent => agent.name.normalize('NFKC').trim().toLowerCase();
  const counts = new Map(main ? [[label(main), 1]] : []);
  for (const agent of candidates) {
    const name = label(agent);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const shortcuts = candidates.filter(agent => counts.get(label(agent)) === 1).slice(0, 2);
  return main ? [main, ...shortcuts] : shortcuts;
}
