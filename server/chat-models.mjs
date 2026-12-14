// Configuration stays server-side. Only id and label are public.
export function chatModels(env, ai) {
  if (env.TORMIE_CHAT_SOL !== '1') return;
  const key = env.TORMIE_OPENAI_API_KEY || env.OPENAI_API_KEY;
  if (!key || !ai.dsh) throw new Error('Sol requires hosted DSH and an OpenAI key.');
  const models = [
    {id:'gpt-6.2-sol', label:'OpenAI · GPT-6.2 Sol', model:'gpt-6.2-sol',
      protocol:'openai-responses', key, endpoint:'https://api.openai.com/v1/responses',
      reasoningEffort:'low', maxInput:922000, contextWindow:1050000, maxOutput:128000},
    {id:'deepseek', label:'DeepSeek · '+ai.model, model:ai.model, protocol:'anthropic'}
  ];
  const preferred = env.TORMIE_CHAT_DEFAULT || models[0].id;
  if (!models.some(m=>m.id===preferred)) throw new Error('Unknown TORMIE_CHAT_DEFAULT.');
  return {preferred, models};
}
