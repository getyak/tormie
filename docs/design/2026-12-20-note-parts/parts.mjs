// Design model only. The host, never a note or a transcript, supplies permissions.
export function plan(message, settings, access) {
  const direct = message.intent === 'chat';
  const skip = reason => ({state:'skip', reason, parts:[]});
  if (message.intent === 'save') return skip('save');
  if (!['automatic','chat'].includes(message.intent)) return skip('save');
  if (!direct && !settings.enabled) return skip('paused');
  if (!access.ai) return skip('ai');

  const allowed = message.parts.filter(part => direct || settings[part.type]);
  const pending = allowed.some(p => p.state === 'pending' && access[p.type]);
  if (pending) return {state:'wait', parts:[]};

  const usable = allowed.filter(p => access[p.type] && p.state === 'ready');
  const reason = allowed.some(p=>p.type==='image' && !access.image) ? 'images' :
    allowed.some(p=>p.type==='voice' && !access.voice) ? 'voice' :
    allowed.some(p=>p.state === 'failed') ? 'failed' : null;
  if (!usable.length) return skip(reason || 'empty');
  return {state:direct?'reply':'review', reason, parts:usable};
}
