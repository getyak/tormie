const contextPrefix = 'Use these admitted conversation messages and reference data for this turn. Reply to the newest user message.\n';

export function dshUserPrompt(context) {
  return contextPrefix + JSON.stringify(context.slice(1));
}

// System and user content are encoded again in the worker's model request.
export function dshContextWireBytes(context) {
  const system = [{ type: 'text', text: context[0].content }];
  const messages = [{ role: 'user', content: [{ type: 'text', text: dshUserPrompt(context) }] }];
  // Keep room for worker framing around this context. Tool schemas are counted separately.
  return Buffer.byteLength(JSON.stringify({ system, messages })) + 512;
}
