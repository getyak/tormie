import { mediaQueryConflict, mediaQueryKind, matchesMedia, mixedMediaQuery } from '../apps/web/note-filter-terms.mjs';
export { mediaQueryConflict, mediaQueryKind, matchesMedia, mixedMediaQuery };
export function mediaCondition(mediaKind, column = 'assets') {
  const mime = prefix => `EXISTS(SELECT 1 FROM json_each(${column}) a WHERE json_extract(a.value,'$.mime_type') LIKE '${prefix}/%')`;
  if (mediaKind === 'audio') return `(kind='audio' OR ${mime('audio')})`;
  if (mediaKind === 'image') return `(kind='image' OR ${mime('image')})`;
  if (mediaKind === 'video') return `(kind='video' OR ${mime('video')})`;
  if (mediaKind === 'file') return `(kind='file' OR EXISTS(SELECT 1 FROM json_each(${column}) a WHERE COALESCE(json_extract(a.value,'$.mime_type'),'') NOT LIKE 'image/%' AND COALESCE(json_extract(a.value,'$.mime_type'),'') NOT LIKE 'audio/%' AND COALESCE(json_extract(a.value,'$.mime_type'),'') NOT LIKE 'video/%'))`;
  if (mediaKind === 'attachment') return `EXISTS(SELECT 1 FROM json_each(${column}) a)`;
  return null;
}
