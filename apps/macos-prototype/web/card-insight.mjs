const { recordBodyLayer } = await import(typeof window === 'undefined' ? '../../web/record-text-layer.mjs' : '/record-text-layer.mjs');

function layer(record) {
  if (['original_text','derived_transcript'].includes(record.sourceLayer)) return record.sourceLayer;
  const meta = record.meta || {};
  return recordBodyLayer(meta.text_layer === undefined && meta.textLayer !== undefined
    ? { ...record, meta: { ...meta, text_layer: meta.textLayer } } : record);
}

// Opening a note is navigation. Only a later human Send may admit a run.
export function cardInsightTarget(state, record, preferredAgent) {
  if (!record || typeof record.id !== 'string' || !Number.isSafeInteger(record.version) || record.version < 1 || typeof record.text !== 'string') throw new Error('Open an available saved version.');
  const coordinate = layer(record);
  const threads = state.threads.filter(thread => !thread.direct && !thread.archived && !thread.delegationId && thread.recordId === record.id && thread.recordVersion <= record.version && (thread.sourceLayer || 'original_text') === coordinate);
  const exact=threads.findLast(t=>t.recordVersion===record.version);
  if(exact)return exact;
  const previous=threads.findLast(t=>!t.requiresNewConversation&&state.agents.some(agent=>agent.id===t.agentId&&agent.enabled));
  if(previous)return previous;
  const enabled = state.agents.filter(agent => agent.enabled);
  const selected = enabled.find(agent => agent.id === preferredAgent) || enabled.find(agent => agent.kind === 'tormie') || enabled.find(agent => agent.kind === 'codex') || enabled[0];
  return {
    id: `insight-draft:${record.id}:${record.version}:${coordinate}`, provisional: true,
    recordId: record.id, recordVersion: record.version, originalText: record.text,
    sourceLayer: coordinate, agentId: selected?.id || null, messages: [],
    source: structuredClone(record), runtimeGeneration: 0,
  };
}
