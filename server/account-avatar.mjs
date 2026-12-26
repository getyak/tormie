import sharp from 'sharp';
import {fail} from './store.mjs';

export async function validateAvatar({photo,tone,revision}){
  const invalid=()=>fail(400,'invalid_avatar','Choose a square JPEG avatar and a profile color.');
  if(!Number.isSafeInteger(revision)||revision<0||!['sage','lake','clay','iris','ink'].includes(tone)||
     typeof photo!=='string'||photo.length>=240000)invalid();
  if(!photo)return;
  if(!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/.test(photo))invalid();
  const bytes=Buffer.from(photo.slice(23),'base64');
  try{
    if(bytes[0]!==255||bytes[1]!==216)throw Error();
    const image=sharp(bytes,{limitInputPixels:320*320,failOn:'warning'});
    const meta=await image.metadata();
    if(meta.format!=='jpeg'||meta.width!==320||meta.height!==320)throw Error();
    await image.raw().toBuffer();
  }catch{invalid();}
}

export function accountAvatar(db,user,input){
  const current=db.prepare('SELECT revision,photo,tone FROM account_avatars WHERE user_id=?').get(user)
    ?? {revision:0,photo:'',tone:'sage'};
  if(!input)return {user_id:user,...current};
  const {revision,photo,tone}=input;
  if(current.revision&&current.photo===photo&&current.tone===tone)return {user_id:user,...current};
  if(current.revision!==revision)fail(409,'avatar_changed','Reopen your profile to review the latest avatar.');
  db.prepare(`INSERT INTO account_avatars(user_id,revision,photo,tone) VALUES(?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,photo=excluded.photo,tone=excluded.tone`)
    .run(user,revision+1,photo,tone);
  return {user_id:user,revision:revision+1,photo,tone};
}
