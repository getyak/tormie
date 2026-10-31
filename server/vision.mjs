import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fail} from './store.mjs';

export function supportsVision(config) {
 return !!config.ai?.enabled && config.ai?.vision === true;
}
// Only the current message's explicitly authorized originals are read. Never
// fetch access-bearing URLs, historical images or arbitrary paths from a quote.
export async function selectedImageParts({store,user,sources,authorized,config}) {
 if(!authorized)return {parts:[],recordIDs:[]};
 if(!supportsVision(config))fail(400,'vision_unavailable','This model is not configured to view photos. Send the originals without photo understanding.');
 const parts=[],recordIDs=[],seen=new Set();
 for(const source of sources.filter(source=>source.purpose === 'attachment' && source.viewing_asset)) for(const descriptor of [source.viewing_asset]) {
  if(!descriptor.mime_type?.startsWith('image/') || seen.has(descriptor.id))continue;
  if(parts.length>=4)fail(400,'image_limit','Share up to four photos with Tormie at once.');
  const asset=store.asset(user,descriptor.id);
  if(asset.sha256!==descriptor.sha256)fail(409,'image_changed','The selected photo no longer matches its saved version.');
  const file=await open(asset.path,'r');let bytes;
  try {
   const stat=await file.stat();
   if(!stat.isFile() || stat.size<1 || stat.size>8*1024*1024)fail(413,'vision_image_limit','Photo understanding supports originals up to 8 MB. The original can still be sent.');
   // Bounded even if a local file changes between stat and reading.
   const buffer=Buffer.alloc(Number(stat.size)+1);let used=0;
   while(used<buffer.length){const {bytesRead}=await file.read(buffer,used,buffer.length-used,null);if(!bytesRead)break;used+=bytesRead;}
   if(used!==stat.size)fail(409,'image_changed','The saved photo changed while being read.');
   bytes=buffer.subarray(0,used);
  } finally {await file.close();}
  if(createHash('sha256').update(bytes).digest('hex')!==asset.sha256)fail(409,'image_changed','The selected photo failed its integrity check.');
  let mime;
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))mime='image/png';
  else if(bytes[0]===255&&bytes[1]===216)mime='image/jpeg';
  else if(['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString('ascii')))mime='image/gif';
  else if(bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP')mime='image/webp';
  else fail(400,'vision_image_format','Photo understanding supports JPEG, PNG, GIF and WebP. Your original remains saved.');
  parts.push({type:'image_url',image_url:{url:`data:${mime};base64,${bytes.toString('base64')}`,detail:'auto'}});
  recordIDs.push(source.record_id);seen.add(asset.id);
 }
 if(!parts.length)fail(400,'no_vision_images','Select a supported photo before asking Tormie to view it.');
 return {parts,recordIDs};
}
