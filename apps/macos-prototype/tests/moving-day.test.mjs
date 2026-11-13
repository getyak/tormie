import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MovingDayState} from '../onboarding-state.mjs';
import {movingDayDecision} from '../web/moving-day-policy.mjs';

test('new install gets one theatre, completion survives relaunch, existing desks skip',()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-welcome-'));
 try{const intro=new MovingDayState(root,false);assert.equal(intro.public().status,'new');intro.complete('automatic');assert.equal(new MovingDayState(root,false).public().status,'complete');assert.equal(new MovingDayState(root+'-old',true).public().status,'complete');}
 finally{rmSync(root,{recursive:true,force:true});rmSync(root+'-old',{recursive:true,force:true});}
});
test('theatre continues automatically only to actual state and never chooses sample or sends',()=>{
 assert.equal(movingDayDecision({status:'new'},'restoring',true),'wait');
 assert.equal(movingDayDecision({status:'new'},'signed_out',true),'continue');
 assert.equal(movingDayDecision({status:'new'},'signed_in',true),'continue');
 assert.equal(movingDayDecision({status:'new'},'signed_in',false),'animate');
 assert.equal(movingDayDecision({status:'complete'},'signed_in',false),'desk');
});
test('kept and fresh returns use a one-time greeting without restarting introduction',()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-return-'));
 try{const state=new MovingDayState(root,true);assert.equal(state.public().returning,'kept');state.acknowledgeReturn();assert.equal(state.public().returning,null);state.markReturn('fresh');const restored=new MovingDayState(root,true);assert.equal(restored.public().returning,'fresh');assert.equal(restored.public().status,'complete');}
 finally{rmSync(root,{recursive:true,force:true});}
});
