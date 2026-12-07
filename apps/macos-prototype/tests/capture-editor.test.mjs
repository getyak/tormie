import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureEditor } from '../web/capture-editor.mjs';

// Simulate a slow parser, not rich-text rendering. The browser acceptance covers
// actual Vditor; this harness checks ownership and IME takeover ordering.
function harness() {
  class Element {
    constructor(tag='div') { this.nodeName=tag.toUpperCase(); this.children=[]; this.handlers={}; this.isConnected=true; this.value=''; this.selectionStart=0; this.selectionEnd=0; }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0]; }
    append(...nodes) { this.children.push(...nodes); for (const node of nodes) node.parentElement=this; }
    setAttribute() {} toggleAttribute() {} addEventListener(name,fn) { this.handlers[name]=fn; }
    replaceWith(node) { this.replacement=node; } replaceChildren(...nodes) { this.children=[]; this.append(...nodes); }
    remove() { this.isConnected=false; } contains(node) { return this===node || this.children.some(child=>child.contains(node)); }
    focus() { document.activeElement=this; }
    setSelectionRange(start,end) { this.selectionStart=start; this.selectionEnd=end; }
    setRangeText(text,start,end) { this.value=this.value.slice(0,start)+text+this.value.slice(end); this.setSelectionRange(start+text.length,start+text.length); }
  }
  const instances=[];
  class Live {
    constructor(element,options) {
      this.options=options; this.value=options.value;
      const input=new Element(); input.isContentEditable=true; element.append(input);
      this.vditor={ir:{element:input}}; instances.push(this);
    }
    setValue(value) {
      this.value=value;
      const line=new Element('p');
      line.append(new Element(value ? '#text' : 'br'));
      this.vditor.ir.element.replaceChildren(line);
    }
    getValue() { return this.value; } destroy() { this.destroyed=true; }
  }
  const saved={document:globalThis.document,window:globalThis.window,MutationObserver:globalThis.MutationObserver};
  globalThis.document={createElement:tag=>new Element(tag)}; globalThis.window={Vditor:Live,Lute:{},VditorI18n:{}};
  globalThis.MutationObserver=class { observe() {} disconnect() {} };
  let owner={key:'a',generation:1}; const changes=[];
  const editor=createCaptureEditor({owner:()=>owner,change:value=>changes.push(value),save(){},modeChanged(){}});
  const slot=new Element(); editor.mount(slot,owner,'Earlier source');
  return {editor,instances,changes,raw:slot.replacement.children[0],replaceOwner(next){owner=next;},restore(){editor.dispose();Object.assign(globalThis,saved);}};
}

test('live history handles Mac redo and publishes the draft before another key can save it',()=>{
  const f=harness();
  try {
    const live=f.instances[0],target=live.vditor.ir.element,actions=[];
    live.vditor.undo={
      addToUndoStack(){actions.push('snapshot');},
      undo(){actions.push('undo');live.value='Earlier source';},
      redo(){actions.push('redo');live.value='Edited source';}
    };
    live.options.after();
    f.editor.focus();
    live.value='Edited source';
    actions.length=0;
    const keydown=target.parentElement.parentElement.handlers.keydown;
    const press=(shiftKey,extra={})=>{
      const event={target,key:shiftKey?'Z':'z',metaKey:true,shiftKey,preventDefault(){this.defaultPrevented=true;},stopPropagation(){},...extra};
      keydown(event);
      return event.defaultPrevented;
    };
    assert.equal(press(false),true);
    assert.equal(f.changes.at(-1),'Earlier source');
    assert.equal(press(true),true);
    assert.equal(f.changes.at(-1),'Edited source');
    assert.equal(press(true,{isComposing:true}),undefined);
    assert.equal(press(true,{altKey:true}),undefined);
    assert.deepEqual(actions,['snapshot','undo','redo']);
  } finally {f.restore();}
});

test('source formatting uses native text insertion so the browser can undo and redo it',()=>{
  const f=harness();
  try {
    f.raw.setSelectionRange(0,7);
    let command;
    document.execCommand=(...args)=>{
      command=args;
      f.raw.setRangeText(args[2],f.raw.selectionStart,f.raw.selectionEnd);
      return true;
    };
    f.editor.insert('bold');
    assert.deepEqual(command,['insertText',false,'**Earlier**']);
    assert.equal(f.changes.at(-1),'**Earlier** source');
  } finally {f.restore();}
});

test('a slow live editor waits for the raw IME commit before taking over',()=>{
  const f=harness(); try {
    f.raw.handlers.compositionstart(); f.raw.value='正在输入';
    f.instances[0].options.after();
    assert.equal(f.raw.hidden,undefined); assert.equal(f.editor.read(),'正在输入'); assert.deepEqual(f.changes,[]);
    f.raw.value='正在输入中文'; f.raw.handlers.compositionend();
    assert.equal(f.raw.hidden,true); assert.equal(f.editor.read(),'正在输入中文'); assert.equal(f.changes.at(-1),'正在输入中文');
  } finally {f.restore();}
});

test('late live callbacks cannot restore the retired owner or its epoch',()=>{
  const f=harness(); try {
    f.replaceOwner({key:'a',generation:2}); f.editor.dispose();
    f.instances[0].options.after(); f.instances[0].options.input('Old account text');
    assert.equal(f.editor.read(),null); assert.deepEqual(f.changes,[]); assert.equal(f.instances[0].destroyed,true);
  } finally {f.restore();}
});

test('a failed third-party teardown cannot retain the old account editor',()=>{
  const f=harness(); try {
    f.instances[0].destroy=()=>{throw new Error('Synthetic teardown failure');};
    assert.doesNotThrow(()=>f.editor.dispose()); assert.equal(f.raw.parentElement.isConnected,false); assert.equal(f.editor.read(),null);
  } finally {f.restore();}
});

test('source Bold at an empty cursor places subsequent writing inside the markers',()=>{
  const f=harness(); try {
    f.raw.value=''; f.editor.insert('bold');
    assert.equal(f.raw.value,'****'); assert.equal(f.raw.selectionStart,2);
    f.raw.setRangeText('hello',f.raw.selectionStart,f.raw.selectionEnd);
    assert.equal(f.editor.read(),'**hello**');
  } finally {f.restore();}
});
