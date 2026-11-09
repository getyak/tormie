import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { markdown } from '../web/markdown.mjs';

// Execute the real client event handlers in a DOM-free harness. No browser, account
// session, model, or archive is involved in this delayed-input boundary check.
function surface() {
  const events = new Map(); const elements = []; const frames = [];
  const root = { clears: 0, replaceChildren() { this.clears++; for (const element of elements) element.isConnected=false; } };
  const overlay = { replaceChildren() {} }; const toast = { textContent:'' }; const save={disabled:true,clicks:0,click(){this.clicks++;}};
  const document = { documentElement:{classList:{toggle(){}}}, addEventListener(name,fn){events.set(name,fn);},
    querySelector(selector){return selector==='#app'?root:selector==='#overlay'?overlay:selector==='#toast'?toast:save;}, querySelectorAll(){return [];} };
  const window = { addEventListener(){} };
  const context = vm.createContext({document,window,location:{search:''},URLSearchParams,Map,Set,console,setTimeout,clearTimeout,requestAnimationFrame:fn=>frames.push(fn)});
  let source=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8').replace(/^import .+;\n/gm,'');
  source=source.slice(0,source.lastIndexOf('\nrender();\ntry { const bootstrap'));
  vm.runInContext(source,context);
  const get=code=>vm.runInContext(code,context);
  return {get,events,root,frames,save,input(value){const element={id:'capture',value,isConnected:true,matches:selector=>selector==='input,textarea'};elements.push(element);return element;}};
}
function owner(key,generation=1){return {workspaceKey:key,account:{workspaceKey:key,generation,status:'signed_in'},host:{},records:[],agents:[],threads:[],runs:[]};}

test('an account transition immediately hides an active composition and ignores its late text events',()=>{
  const f=surface();const app=f.get('app');app.state=owner('account:a');app.capture='Earlier A draft';
  const input=f.input('Unfinished A composition');f.events.get('compositionstart')({target:input});
  f.get('resetWorkspace')(owner('account:b',2).account);
  assert.ok(f.root.clears>0);assert.equal(input.isConnected,false);assert.equal(f.get('composing'),false);
  f.events.get('compositionend')({target:input});f.events.get('input')({target:input});
  assert.equal(app.capture,'');assert.equal(app.state.workspaceKey,'account:b');
  assert.equal(f.get('draftOwners').get('account:a').capture,'Unfinished A composition');
});

test('ordinary composition defers rendering and retains the committed draft for its same owner',()=>{
  const f=surface();const app=f.get('app');app.state=owner('account:a');const input=f.input('一段还没有写完的想法');
  f.events.get('compositionstart')({target:input});f.get('render')();
  assert.equal(f.get('deferredRender'),true);assert.equal(f.root.clears,0);
  f.events.get('compositionend')({target:input});assert.equal(app.capture,input.value);assert.equal(f.get('composing'),false);assert.equal(f.frames.length,1);
});

test('ordinary notes with incomplete Markdown headings render safely without interpreting raw HTML',()=>{
  for(const text of ['# ','## \t','###\t','A note\n\n# \n\nStill writing.','# A title\n\n## \t\n<script>original</script>']){
    const original=text;const html=markdown(text);assert.equal(text,original);assert.equal(typeof html,'string');assert.ok(!html.includes('<script>'));
  }
});

test('note presentation preserves authored soft line breaks',()=>{ assert.equal(markdown('First line\nSecond line',{preserveLineBreaks:true}),'<p>First line<br>Second line</p>'); });


test('capture shortcut saves once, prevents an extra newline, and ignores retired or composing editors',()=>{
  const f=surface();f.get('app').state=owner('account:a');const input=f.input('A draft');let prevented=0;
  const key={target:input,key:'Enter',metaKey:true,preventDefault(){prevented++;}};
  f.events.get('keydown')(key);assert.equal(f.save.clicks,1);assert.equal(prevented,1);
  f.events.get('compositionstart')({target:input});f.events.get('keydown')({...key,isComposing:true});assert.equal(f.save.clicks,1);
  f.get('resetWorkspace')(owner('account:b',2).account);f.events.get('keydown')(key);assert.equal(f.save.clicks,1);
});
