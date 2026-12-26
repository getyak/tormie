// One personal workspace. No ambient .env, public sign-up, OAuth or hosted relay.
import { execFileSync } from 'node:child_process';
import { X509Certificate, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, statSync } from 'node:fs';
import { createServer, request } from 'node:https';
import { homedir, networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { personalAI } from './personal-ai.mjs';
import { configuration } from '../server/config.mjs';
import { createApplication } from '../server/http.mjs';
import { createPreviewServer, closePreviewServer } from './serve.mjs';

process.umask(0o077);
const root = resolve(process.env.TORMIE_HOME || join(homedir(), '.local/share/tormie-self-host'));
const file = name => join(root, name);
const read = name => readFileSync(file(name), 'utf8');
const write = (name, value) => {
  const tmp = file('.' + randomBytes(12).toString('hex'));
  writeFileSync(tmp, value, { flag: 'wx', mode: 0o600 });
  renameSync(tmp, file(name));
};
const [action,option] = process.argv.slice(2);
const ai = personalAI({root,read,write});
const local = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(ip);
const address = () => {
  const interfaces = networkInterfaces();
  const names = process.env.TORMIE_INTERFACE ? [process.env.TORMIE_INTERFACE] : ['en0','en1','eth0','wlan0'];
  const ip = names.flatMap(name => interfaces[name] || []).find(a => !a.internal && a.family === 'IPv4' && local(a.address));
  if (!ip) throw new Error('Join a private Wi-Fi network or set TORMIE_INTERFACE to a private network interface.');
  return ip.address;
};
function init() {
  mkdirSync(root, { recursive:true, mode:0o700 });
  if (statSync(root).mode & 0o077) throw new Error('Choose a private directory accessible only to you.');
  if (['owner.json','data','key.pem','cert.pem'].some(name=>existsSync(file(name)))) throw new Error('This workspace already exists. Start it or choose a new empty TORMIE_HOME.');
  const host = process.platform === 'darwin'
    ? execFileSync('/usr/sbin/scutil',['--get','LocalHostName'],{encoding:'utf8'}).trim().toLowerCase() + '.local'
    : address();
  const port = Number(process.env.TORMIE_PORT || 8379);
  if (!/^[a-z0-9.-]+$/.test(host) || !Number.isInteger(port) || port<1024 || port>65535) throw new Error('Invalid host or port.');
  const san = host.endsWith('.local') ? 'DNS:' + host : 'IP:' + host;
  const conf = '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=leaf\n[dn]\nCN=' + host +
    '\n[leaf]\nsubjectAltName=' + san + '\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n';
  write('openssl.cnf', conf);
  execFileSync('openssl',['req','-new','-x509','-newkey','rsa:3072','-nodes','-sha256','-days','365',
    '-config',file('openssl.cnf'),'-keyout',file('key.pem'),'-out',file('cert.pem')],{stdio:'ignore'});
  const owner = { host, port, email:process.env.TORMIE_OWNER_EMAIL || 'owner@personal.invalid', password:randomBytes(32).toString('hex') };
  write('owner.json',JSON.stringify(owner));
  console.log('Created a private workspace. Start the server, then run the pair command.');
}
if (action === 'init') { init(); await ai.setup(); process.exit(0); }
if (!['start','pair','status','ai'].includes(action)) throw new Error('Use init, start, pair, ai [off] or status.');
const owner = JSON.parse(read('owner.json'));
const origin = 'https://' + owner.host + ':' + owner.port;
const cert = read('cert.pem');
const pin = new X509Certificate(cert).fingerprint256.replaceAll(':','').toLowerCase();
if (action === 'start') {
  const config = configuration({ TORMIE_DATA_DIR:file('data'), TORMIE_PUBLIC_URL:origin,
    TORMIE_PHOTON_URL:'off', TORMIE_PERSONAL_SERVER:'1' });
  config.local_certificate_pin = pin;
  ai.reload(config);
  const app = createApplication({config});
  if (!owner.id) {
    if (app.store.db.prepare('SELECT count(*) AS n FROM users').get().n) throw new Error('Existing data has no matching owner. Restore the original owner file.');
    owner.id = app.store.createUser(owner.email,owner.password).id;
    write('owner.json',JSON.stringify(owner));
  }
  const api = app.store.publicUser(owner.id);
  if (api.email !== owner.email) throw new Error('Owner identity has changed. Check the original account.');
  const tls = {key:read('key.pem'),cert,minVersion:'TLSv1.2'};
  const server = createPreviewServer({ application:app, serverFactory:handler=>createServer(tls,(req,res)=>{
    if (req.headers.host !== new URL(origin).host || !local(req.socket.remoteAddress)) return res.writeHead(403).end();
    return handler(req,res);
  }) });
  // Bind only the chosen private interface. Do not listen on a public or VPN interface.
  const ip = address();
  server.listen(owner.port, ip, ()=>console.log('Personal server listening on the private network.'));
  setInterval(()=>ai.reload(config),1000).unref();
  const shutdown = async () => { await closePreviewServer(server,app); process.exit(0); };
  process.once('SIGTERM',shutdown);
  process.once('SIGINT',shutdown);
  setInterval(()=>{try { if (address() !== ip) void shutdown(); } catch { void shutdown(); }},15000).unref();
} else {
  if (action === 'ai') {
    if (option && option !== 'off') throw new Error('Use ai or ai off. Enter the key only in the Mac dialog.');
    const changed = await ai.setup(option || 'configure');
    if (changed === undefined) process.exit(0);
    console.log('Running servers pick up this change automatically. Use status to check.');
    process.exit(0);
  }
  const ip = address();
  const call = (path, body, token) => new Promise((resolve,reject)=>{
    const req = request(origin + '/api/v1/' + path, { method:body?'POST':'GET', ca:cert, agent:false,
      lookup:(_host,opts,cb)=>opts.all ? cb(null,[{address:ip,family:4}]) : cb(null,ip,4),
      headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token, 'x-tormie-user-id':owner.id}:{})}
    },res=>{
      let raw='';
      res.setEncoding('utf8').on('data',chunk=>{raw+=chunk;}).on('end',()=>{
        try {
          if (res.statusCode>=300) throw new Error('Personal server HTTP ' + res.statusCode);
          resolve(JSON.parse(raw));
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(8000,()=>req.destroy(new Error('Personal server did not respond.')));
    req.on('error',reject).end(body ? JSON.stringify(body) : undefined);
  });
  if ((await call('health')).product!=='Tormie' || !(await call('config')).capabilities.phone_code_v1) throw new Error('Check the server version.');
  if (action==='status') {
    const enabled = (await call('config')).capabilities.ai;
    console.log('Personal server is ready for iPhone pairing.',enabled ? 'AI provider configured. Review processing permissions on iPhone.' : 'Notes only. Set up AI replies with node scripts/self-host.mjs ai.');
    process.exit(0);
  }
  // Upgrades without an existing preference get the same choice before the
  // two-minute code starts. A skipped choice is remembered across pairings.
  if (await ai.setup()) {
    await delay(1100);
    if (!(await call('config')).capabilities.ai) console.log('AI is not active yet. Check the Mac keychain and restart the server.');
  }
  const auth = await call('auth/email/login',{ email:owner.email,password:owner.password,client:'native' });
  const token = auth.access_token;
  const page = 'phone-' + randomBytes(10).toString('hex') + '.html';
  try {
    if (auth.session.realm!==origin || auth.user.id!==owner.id) throw new Error('Wrong owner.');
    const session = await call('auth/session',null,token);
    if (session.session.realm!==origin || session.user.id!==owner.id) throw new Error('Check the owner session.');
    const ticket = await call('auth/phone/issue',{},token);
    const template = readFileSync(fileURLToPath(new URL('../apps/web/pair-phone.html',import.meta.url)),'utf8');
    function render(state) {
      write(page+'.status.js','window.localPairStatus = '+JSON.stringify(state)+';');
      const data = state==='waiting'?ticket:{state};
      write(page,template.replace('/* local invitation */ null',JSON.stringify(data).replaceAll('<','\\u003c')));
    }
    render('waiting');
    if (process.platform==='darwin' && !process.env.TORMIE_HEADLESS) execFileSync('/usr/bin/open',[file(page)]);
    else if (process.stdout.isTTY) {
      const qr = (await import('qrcode')).default;
      console.log(await qr.toString(JSON.stringify({type:ticket.type,server:origin,code:ticket.code,pin}),{type:'terminal',small:true}));
      console.log(origin,'·',ticket.code);
    }
    let state='waiting';
    while (state==='waiting' && Date.now()<Date.parse(ticket.expires_at)) {
      await delay(1200);
      state=(await call('auth/phone/status',{id:ticket.id},token)).state;
    }
    render(state==='connected'?'connected':'expired');
    console.log(state==='connected'?'iPhone connected.':'Invitation expired.');
    await delay(4000);
  } finally {
    for(const item of [page, page+'.status.js']) if (existsSync(file(item))) unlinkSync(file(item));
    await call('auth/logout',{},token).catch(()=>{});
  }
}
