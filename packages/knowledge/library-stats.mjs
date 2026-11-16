/** Compatibility with services predating the stats tool. The caller must prove
 * unrestricted library authority; a selected/saved Agent grant cannot use this.
 * Only metadata leaves this function. Never enumerate pages or infer a total. */
export async function withLibraryStatsCompatibility({name,args={},libraryAllowed=false,call,readMetadata}){
 try{return await call();}
 catch(error){
  const unfiltered=args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(key=>key==='filters')&&(args.filters===undefined||args.filters&&typeof args.filters==='object'&&!Array.isArray(args.filters)&&Object.keys(args.filters).length===0);
  if(name!=='tormie_notes_stats'||!libraryAllowed||!unfiltered||error?.status!==400||error?.code!=='invalid_card_tool')throw error;
  const page=await readMetadata();
  const count=page?.total,rows=page?.records;
  if(!Number.isSafeInteger(count)||count<0||!Array.isArray(rows)||rows.length!==Math.min(count,1)||(page.next_cursor&&count<=rows.length))throw Object.assign(new Error('The service returned invalid note-count metadata.'),{status:502,code:'invalid_stats_response'});
  return {result:{count,scope:'library',as_of:typeof page.server_time==='string'&&Number.isFinite(Date.parse(page.server_time))?page.server_time:new Date().toISOString(),filters:{},provenance:{kind:'service_total_compatibility',endpoint:'records?limit=1'}}};
 }
}
