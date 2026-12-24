// Extract the generated speech reference from a Fish Audio MCP tool result.
// The provider returns JSON text content and a permanent audio URL; long
// requests can instead return a task_id, which yields no audio yet.
const boundedString=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value)?value:undefined;

export function fishSpeech(result){
 if(!result||typeof result!=='object'||result.isError===true)return null;
 const candidates=[];
 if(result.structuredContent&&typeof result.structuredContent==='object'&&!Array.isArray(result.structuredContent))candidates.push(result.structuredContent);
 if(Array.isArray(result.content))for(const item of result.content){
  if(item?.type!=='text'||typeof item.text!=='string'||item.text.length>200000)continue;
  const text=item.text.trim();
  if(!text.startsWith('{')||!text.endsWith('}'))continue;
  try{const value=JSON.parse(text);if(value&&typeof value==='object'&&!Array.isArray(value))candidates.push(value);}catch{}
 }
 for(const candidate of candidates){
  const audio_url=boundedString(candidate.audio_url,2048)?.trim();
  if(!audio_url||/\s/.test(audio_url))continue;
  const text=boundedString(candidate.text,4000),voice_id=boundedString(candidate.voice_id,128),model=boundedString(candidate.model,64);
  return {audio_url,...(text?{text}:{}),...(voice_id?{voice_id}:{}),...(model?{model}:{})};
 }
 return null;
}

export function speechExtension(mimeType){
 return ({'audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/m4a':'m4a','audio/wav':'wav','audio/x-wav':'wav','audio/ogg':'ogg','audio/webm':'webm','audio/aac':'aac','audio/flac':'flac','audio/x-flac':'flac'})[mimeType]||'audio';
}

export const maxVoiceReplyBytes=20*1024*1024;
