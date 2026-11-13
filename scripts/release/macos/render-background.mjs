import {createServer} from 'node:http';
import {readFileSync,mkdirSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../..'),output=resolve(process.argv[2]);
mkdirSync(output,{recursive:true});
const files={'/':join(here,'dmg-background.html'),'/three.module.js':join(root,'node_modules/three/build/three.module.js'),'/three.core.js':join(root,'node_modules/three/build/three.core.js'),'/wave.png':join(root,'design/assets/tormie/wave.png')};
const server=createServer((q,r)=>{const path=files[q.url];if(!path){r.writeHead(404).end();return;}r.setHeader('Content-Type',q.url.endsWith('.js')?'text/javascript':q.url.endsWith('.png')?'image/png':'text/html');r.end(readFileSync(path));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true});
try{for(const scale of [1,2]){const page=await browser.newPage({viewport:{width:680,height:430},deviceScaleFactor:scale});await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.artworkReady);await page.screenshot({path:join(output,scale===1?'background.png':'background@2x.png')});await page.close();}}
finally{await browser.close();await new Promise(r=>server.close(r));}
