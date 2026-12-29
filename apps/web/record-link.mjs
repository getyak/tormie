// Saved-note link identity shared by the desktop clients and CLI/MCP tools.
// Keep DOM and menu code out of this module: packages import it directly.
export function recordLink(record) {
 if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(record?.id||'')||!Number.isSafeInteger(record.version)||record.version<1)throw new Error('Choose a saved note version.');
 return 'tormie://record/'+record.id+'?version='+record.version;
}

// A copied local link is readable only by the owning host. Never dispatch a
// custom scheme to the OS, even for well-formed links.
export function localLinkSpans(text) {
 if(!text?.includes('tormie://record/'))return [];
 const spans=[];
 const pattern=/(?:^|[\s(（「【，。])((?:tormie:\/\/record\/)([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\?version=([1-9]\d*))(?=$|[\s)）」】，。！？、]|[,.!?](?:\s|$))/gu;
 for (const match of text.matchAll(pattern)) {
  const end=match.index+match[0].length,version=Number(match[3]);
  if(Number.isSafeInteger(version))spans.push({start:end-match[1].length,end,record_id:match[2],version});
 }
 return spans;
}

export function noteReferences(blocks,origins) {
 const targets=[];
 for(const block of blocks) {
  let linked=false;
  for(const token of block.children||[]) {
   if(token.type==='link_close')linked=false;
   if(token.type==='text'&&!linked) {
    for(const {record_id,version} of localLinkSpans(token.content))targets.push({record_id,version});
   }
   if(token.type!=='link_open')continue;
   linked=true;
   let url;
   try {url=new URL(token.attrGet('href'));}catch{continue;}
   const id=url.searchParams.get('record'),version=url.searchParams.get('version');
   if(!origins.includes(url.origin)||url.username||url.password||url.hash||url.pathname!=='/'||
      url.searchParams.size!==2||!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)||
      !/^[1-9]\d*$/.test(version)||!Number.isSafeInteger(Number(version)))continue;
   targets.push({record_id:id,version:Number(version)});
  }
 }
 return targets;
}
