import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fail} from './store.mjs';

export const MAX_VISION_IMAGES = 4;
export function supportsVision(config) {
 return !!config.ai?.enabled && config.ai?.vision === true;
}
// Read only explicitly authorized attachments and the exact saved card version.
// Source URLs and arbitrary paths never determine which image bytes are sent.
export async function selectedImageParts({store,user,sources,authorized,config,anchor,imagePreviews,includeAttachments=true}) {
 if(!authorized)return {parts:[],references:[]};
 if(!supportsVision(config))fail(400,'vision_unavailable','This model is not configured to view photos. Send the originals without photo understanding.');
 const parts=[],references=[],seen=new Map();
 for(const source of sources) {
  const anchored=anchor && source.record_id===anchor.record_id && source.version===anchor.version && source.coordinate===anchor.coordinate;
  const descriptors=anchored ? (source.assets || []) : includeAttachments && source.purpose==='attachment' && source.viewing_asset ? [source.viewing_asset] : [];
  for(const descriptor of descriptors) {
    if(!descriptor.mime_type?.startsWith('image/'))continue;
    const reference={record_id:source.record_id,version:source.version};
    if(!references.some(item=>item.record_id===reference.record_id && item.version===reference.version))
     references.push(reference);
    if(seen.has(descriptor.id)){
     if(seen.get(descriptor.id)!==descriptor.sha256)fail(409,'image_changed','The selected photo no longer matches its saved version.');
     continue;
    }
    if(parts.length>=MAX_VISION_IMAGES)fail(400,'image_limit','Share up to four photos with Tormie at once.');
    const asset=store.asset(user,descriptor.id);
    if(asset.sha256!==descriptor.sha256)fail(409,'image_changed','The selected photo no longer matches its saved version.');
    const file=await open(asset.path,'r');let bytes;
    try {
     const stat=await file.stat();
     const limit=(anchored && imagePreviews ? 30 : 8)*1024*1024;
     if(!stat.isFile() || stat.size<1 || stat.size>limit)fail(413,'vision_image_limit','This saved photo exceeds the image analysis size limit. Its original remains saved.');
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
    if(anchored && imagePreviews && (!mime || bytes.length>8*1024*1024)){
     const preview=await imagePreviews.read(user,descriptor.id,1600);
     bytes=Buffer.from(preview.data);mime='image/webp';
    }
    if(!mime)fail(400,'vision_image_format','Photo understanding supports JPEG, PNG, GIF and WebP. Your original remains saved.');
    parts.push({type:'image_url',image_url:{url:`data:${mime};base64,${bytes.toString('base64')}`,detail:'auto'}});
    seen.set(descriptor.id,descriptor.sha256);
  }
 }
 if(!parts.length)fail(400,'no_vision_images','Select a supported photo before asking Tormie to view it.');
 return {parts,references};
}
