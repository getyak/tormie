import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
const directory=mkdtempSync(join(tmpdir(),'tormie-native-devices-'));
const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
const user=app.store.createUser('devices-native@example.invalid','synthetic-password');
const current=app.store.issueSession(user.id,{device:{client:'ios',platform:'iOS',sign_in_method:'email'}});
const peer=app.store.issueSession(user.id,{device:{client:'macos',platform:'macOS',sign_in_method:'email'}});
app.store.issueSession(user.id,{device:{client:'web',platform:'Windows',browser:'Chrome',sign_in_method:'email'}});
const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
writeFileSync(process.argv[2],JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,owner:user.id,token:current.token,peer_token:peer.token}),{mode:0o600});
let closed=false;async function close(){if(closed)return;closed=true;server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
