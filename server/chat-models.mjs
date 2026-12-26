// Configuration stays server-side. Only id and label are public.
// Thinking depths are stable across models; each route maps them to provider values.
export const chatThinkingDepths = ['low', 'medium', 'high'];
const solThinking = { default: 'low', levels: { low: 'low', medium: 'medium', high: 'high' } };
const deepseekThinking = { default: 'medium', levels: { low: 'low', medium: 'high', high: 'max' } };

export function chatThinking(route, depth) {
  const levels = route?.thinking?.levels;
  if (!levels?.[route.thinking.default]) return;
  const key = Object.hasOwn(levels, depth) ? depth : route.thinking.default;
  return { depth: key, effort: levels[key] };
}

// DeepSeek's Anthropic Messages API keeps thinking enabled and takes its
// effort separately. Apply the account's depth to every admitted request.
export function applyAnthropicThinking(body, thinking) {
  if (!thinking) return body;
  body.thinking = { type: 'enabled' };
  body.output_config = { effort: thinking.effort };
  return body;
}

export function chatModels(env, ai) {
  if (env.TORMIE_CHAT_SOL !== '1') return;
  const key = env.TORMIE_OPENAI_API_KEY || env.OPENAI_API_KEY;
  if (!key || !ai.dsh) throw new Error('Sol requires hosted DSH and an OpenAI key.');
  const models = [
    {id:'gpt-6.2-sol', label:'OpenAI · GPT-6.2 Sol', model:'gpt-6.2-sol',
      protocol:'openai-responses', key, endpoint:'https://api.openai.com/v1/responses',
      reasoningEffort:'low', thinking: solThinking, maxInput:922000, contextWindow:1050000, maxOutput:128000},
    {id:'deepseek', label:'DeepSeek · '+ai.model, model:ai.model, protocol:'anthropic', thinking: deepseekThinking}
  ];
  const preferred = env.TORMIE_CHAT_DEFAULT || models[0].id;
  if (!models.some(m=>m.id===preferred)) throw new Error('Unknown TORMIE_CHAT_DEFAULT.');
  return {preferred, models};
}
