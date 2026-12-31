import { recordBodyLayer } from './record-text-layer.mjs';
import { cachedMatches, usable } from './related-notes.mjs';
import { imagePreviewURL, supportsImagePreview } from './api.mjs';
import { markdownTokens } from './workspace-markdown.mjs';
import { noteReferences } from './record-link.mjs';
import { activeTranslator } from './interface-language.mjs';

const visible = record => record && !record.pendingSync && record.version>0 && !record.library_organization?.excluded;
export function noteMapSource(host, nearby) {
  const features = host.capabilities?.() || {};
  const identity = host.getIdentity();
  const references = record => {
    if (recordBodyLayer(record)!=='original_text' || !/record=|tormie:\/\/record\//.test(record.text)) return [];
    return noteReferences(markdownTokens(record.text,{isNote:true}),[identity?.origin,globalThis.location?.origin].filter(Boolean));
  };
  const call = (path, signal, options) => host.request(path, {identity, signal, ...options});
  // Compact an internal address for scanning. The reader always gets the
  // unchanged body and the exact revision, including the original URL.
  const label=activeTranslator()('map.parent');
  const excerpt = value => String(value||'').slice(0,1200).replace(
    /(?:tormie:\/\/record\/|https?:\/\/[^/\s]+\/\?record=)[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}[?&]version=([1-9]\d*)(?=$|[\s。，、)）])/giu,
    (address,v)=>{
      if(!address.startsWith('tormie:') && ![identity?.origin,globalThis.location?.origin].some(o=>o&&address.startsWith(o+'/')))return address;
      return '↗ '+label+' v'+v;
    });
  function node(record) {
    const photo = record.assets?.find(asset => supportsImagePreview(asset.mime_type));
    const url = photo && features.image_previews && host.assetURL?.(photo,record);
    return {id:record.id, version:record.version, text:record.text||'', excerpt:excerpt(record.text), date:record.captured_at||record.created_at,
      coordinate:recordBodyLayer(record), photo:url ? imagePreviewURL(url,480) : null};
  }
  const api = {
    node,
    async load(focus,signal,preview=false) {
      const ref = {record_id:focus.id, version:focus.version, coordinate:focus.coordinate};
      const path = '/records/'+focus.id;
      const query = '?version='+focus.version;
      const cache=new Map(nearby().filter(visible).map(n=>[n.id,n]));
      const saved = next => {
        const record=cache.get(next.id);
        return record?.version===next.version&&recordBodyLayer(record)===next.coordinate ? record : null;
      };
      const local = saved(focus);
      let limited = !features.related_note_sources;
      const safe = async request => {
        try { return await request; }
        catch(error) {
          if (signal.aborted || (error.status && error.status<500) || !local) throw error;
          limited = true;
          return null;
        }
      };
      const [explicit, related, original] = await Promise.all([
        features.note_connections ? safe(call(path+'/links'+query,signal)) : null,
        !preview && features.related_note_sources ? safe(call(path+'/related'+query+'&coordinate='+ref.coordinate,signal)) : null,
        !preview && !local && features.exact_record_versions ? safe(call(path+'/versions/'+focus.version,signal)) : null,
      ]);
      if (original && (original.record?.id!==focus.id || original.record?.version!==focus.version || !visible(original.record))) throw Error();
      const base = original?.record || local;
      const list = [], seen=new Set();
      function add(item, kind) {
        if (!usable(item,ref)) return;
        const key=item.ref.record_id+'@'+item.ref.version;
        if(seen.has(key))return;
        seen.add(key);
        const next = {id:item.ref.record_id,version:item.ref.version,text:item.preview,excerpt:excerpt(item.preview),date:item.captured_at,coordinate:item.ref.coordinate};
        const cached = saved(next);
        list.push({
          ...(cached ? node(cached) : next),
          kind, terms:item.matched_terms?.filter(word=>typeof word==='string') || [],
          anchorVersion:item.anchor_version,linkID:item.link_id});
      }
      if (explicit) {
        for (const item of explicit.items) if (['manual','parent','child','outgoing','incoming'].includes(item.kind)) add(item,item.kind);
      } else if (base) {
        const outgoing = references(base);
        const cites = (refs,target) => refs.some(ref=>ref.record_id===target.id && ref.version===target.version);
        for (const item of cache.values()) {
          const parent = item.meta?.annotation_source;
          const origin = base.meta?.annotation_source;
          const kind = parent?.record_id===base.id && parent.version===base.version ? 'child' :
            origin?.record_id===item.id && origin.version===item.version ? 'parent' :
            cites(outgoing,item) ? 'outgoing' : item.text?.includes(base.id)&&cites(references(item),base) ? 'incoming' : null;
          if (kind) add({ref:{record_id:item.id,version:item.version,coordinate:recordBodyLayer(item)},
            captured_at:item.captured_at,preview:item.text||'',anchor_version:kind==='child'?parent.version:undefined},kind);
        }
      }
      if (!preview) for (const item of related?.items || (base ? cachedMatches(base,nearby()) : [])) add(item,'similar');
      return {focus:base?node(base):focus,items:list,limited};
    },
  };
  if (features.note_connections) {
    api.preview = async (focus,signal) => (await api.load(focus,signal,true)).items;
    api.search = async (text,cursor,signal) => {
      const query = new URLSearchParams({q:text,limit:24});
      if(text){query.set('match','keywords');query.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');}
      if (cursor) query.set('cursor',cursor);
      const page = await call('/records?'+query,signal);
      return {items:page.records.filter(visible).map(node),cursor:page.next_cursor};
    };
    api.change = (focus,target,remove,signal) => call('/records/'+focus.id+'/links',signal,{method:'PUT',
      body:{version:remove ? target.anchorVersion : focus.version,record_id:target.id,other_version:target.version,
        ...(remove?{remove:target.linkID}:{})}});
  }
  return api;
}
