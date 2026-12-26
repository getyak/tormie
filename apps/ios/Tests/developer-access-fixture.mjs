import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
const directory=mkdtempSync(join(tmpdir(),'tormie-native-developer-'));
const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
const user=app.store.createUser('developer-native@example.invalid','synthetic-password');
const current=app.store.issueSession(user.id,{device:{client:'ios',platform:'iOS',sign_in_method:'email'}});
const cliToken='tmk_'+randomBytes(32).toString('base64url');
const cliHash=createHash('sha256').update(cliToken).digest('hex');
const server=createServer(app.handle);
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const response=await fetch(origin+'/api/v1/auth/cli/device/start',{
  method:'POST',headers:{'content-type':'application/json','x-tormie-client':'ios'},
  body:JSON.stringify({access:'read',token_hash:cliHash}),
});
const challenge=await response.json();
if(!response.ok||typeof challenge.user_code!=='string')throw new Error('CLI device start failed: '+JSON.stringify(challenge));
writeFileSync(process.argv[2],JSON.stringify({origin,owner:user.id,token:current.token,cliUserCode:challenge.user_code,cliToken}),{mode:0o600});
let closed=false;
async function close(){if(closed)return;closed=true;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);
process.on('SIGINT',close);
