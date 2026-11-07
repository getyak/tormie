import {createServer} from 'node:http';
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';

// Disposable loopback fixture with no real account, provider or third-party data.
if(!process.env.NODE_TEST_CONTEXT)throw new Error('Run this fixture with the explicit native test context.');
const directory=mkdtempSync(join(tmpdir(),'tormie-native-onboarding-'));
let calls=0;
let dropNextCall=false;
const remote=createServer(async(req,res)=>{
 if(req.url!='/mcp'||req.method!=='POST'){res.writeHead(405).end();return;}
 const server=new McpServer({name:'synthetic-native-service',version:'1.0.0'});
 server.registerTool('echo',{description:'Returns the synthetic value you supply.',inputSchema:{value:z.string()}},async({value})=>{calls++;return {content:[{type:'text',text:value}]};});
 const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
 res.on('close',()=>{transport.close();server.close();});
 try{await server.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500).end();}
});
await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
const remoteURL=`http://127.0.0.1:${remote.address().port}/mcp`;
const app=createApplication({config:{...configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'}),connections:{timeout_ms:2000,test_network:{allow_loopback:true}}}});
app.store.createUser('native@synthetic.invalid','synthetic-only-pass');
const server=createServer((req,res)=>{
 if(req.url==='/api/v1/__fixture_info'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({remote_url:remoteURL,calls}));return;}
 if(req.url==='/api/v1/__fixture_drop_next_call'){dropNextCall=true;res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');return;}
 if(dropNextCall&&req.url.endsWith('/call')){dropNextCall=false;res.end=()=>{res.destroy();return res;};}
 const send=()=>app.handle(req,res);
 if(req.headers['x-synthetic-delay'])setTimeout(send,150);else void send();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
writeFileSync(process.argv[2],String(server.address().port));
async function close(){server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>remote.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
