import { segmentNoteQuery } from '../apps/web/note-filter-terms.mjs';

const mediaWords = new Map([
  ['语音','audio'],['录音','audio'],['音频','audio'],['声音','audio'],['audio','audio'],['voice','audio'],['recording','audio'],['recordings','audio'],
  ['图片','image'],['照片','image'],['图像','image'],['相片','image'],['image','image'],['images','image'],['photo','image'],['photos','image'],['picture','image'],['pictures','image'],
  ['视频','video'],['录像','video'],['video','video'],['videos','video'],
  ['文件','file'],['文档','file'],['file','file'],['files','file'],['document','file'],['documents','file'],
  ['附件','attachment'],['attachment','attachment'],['attachments','attachment']
]);
const mediaFillers = new Set(['我的','所有','全部','一些','这些','那些','一个','一张','一条','一份','里','中','的','这个','那个']);
export function mediaQueryKind(query) {
  const terms = segmentNoteQuery(query).filter(term => !mediaFillers.has(term));
  if (!terms.length) return null;
  let kind = null;
  for (const term of terms) {
    const next = mediaWords.get(term);
    if (!next || (kind && kind !== next)) return null;
    kind = next;
  }
  return kind;
}
export function matchesMedia(kind, assets = [], mediaKind) {
  const mimes = (Array.isArray(assets) ? assets : []).map(asset => typeof asset === 'string' ? null : asset?.mime_type).filter(value => typeof value === 'string');
  const has = prefix => mimes.some(value => value.startsWith(prefix));
  if (mediaKind === 'audio') return kind === 'audio' || has('audio/');
  if (mediaKind === 'image') return kind === 'image' || has('image/');
  if (mediaKind === 'video') return kind === 'video' || has('video/');
  if (mediaKind === 'file') return kind === 'file' || mimes.some(value => !/^(?:audio|image|video)\//u.test(value));
  if (mediaKind === 'attachment') return (Array.isArray(assets) ? assets.length : 0) > 0;
  return false;
}
export function mediaCondition(mediaKind, column = 'assets') {
  const mime = prefix => `EXISTS(SELECT 1 FROM json_each(${column}) a WHERE json_extract(a.value,'$.mime_type') LIKE '${prefix}/%')`;
  if (mediaKind === 'audio') return `(kind='audio' OR ${mime('audio')})`;
  if (mediaKind === 'image') return `(kind='image' OR ${mime('image')})`;
  if (mediaKind === 'video') return `(kind='video' OR ${mime('video')})`;
  if (mediaKind === 'file') return `(kind='file' OR EXISTS(SELECT 1 FROM json_each(${column}) a WHERE COALESCE(json_extract(a.value,'$.mime_type'),'') NOT LIKE 'image/%' AND COALESCE(json_extract(a.value,'$.mime_type'),'') NOT LIKE 'audio/%' AND COALESCE(json_extract(a.value,'$.mime_type'),'') NOT LIKE 'video/%'))`;
  if (mediaKind === 'attachment') return `EXISTS(SELECT 1 FROM json_each(${column}) a)`;
  return null;
}
