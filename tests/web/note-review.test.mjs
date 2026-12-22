import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNoteLines} from '../../apps/web/note-review.mjs';

test('note review preserves every original and suggested line, including repeated and blank lines',()=>{
  for(const [before,after,added,removed] of [
    ['正文','正文\n\n简体版',2,0],
    ['one\ntwo\nthree','one\nthree',0,1],
    ['a\nb\na\nb\na','a\nc\na\nc\na',2,2],
    ['\n A \n','\n A  \n',1,1],
    ['🍵\r\n','🍵\r\n',0,0],
    ['x\n'.repeat(2000),'y\n'.repeat(2000),2000,2000]
  ]){
    const result=compareNoteLines(before,after);
    assert.equal(result.added,added);
    assert.equal(result.removed,removed);
    const old=[],next=[];
    for(const group of result.groups){
      assert.equal(group.oldLine,old.length+1);
      assert.equal(group.newLine,next.length+1);
      if(group.kind!=='add')old.push(...group.lines);
      if(group.kind!=='remove')next.push(...group.lines);
    }
    assert.equal(old.join('\n'),before);
    assert.equal(next.join('\n'),after);
  }
});
