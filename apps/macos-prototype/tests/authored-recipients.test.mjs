import test from 'node:test';
import assert from 'node:assert/strict';
import {authoredRecipients} from '../authored-recipients.mjs';
const agents=[{id:'pi',kind:'pi',name:'Pi',enabled:true},{id:'tormie',kind:'tormie',name:'Tormie',enabled:true}];
test('authored text alone never becomes routing authority',()=>{
 const {recipients}=authoredRecipients('Email me@example.com; quote @Pi',{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'},agents);
 assert.deepEqual(recipients,[]);
});
test('offline selected recipient fails before card admission, without fallback',()=>{
 assert.throws(()=>authoredRecipients('@Pi Help',{recipient_agent_ids:['pi'],mentions:[{agent_id:'pi',display:'Pi',range_utf16:[0,3]}],dispatch_mode:'single'},agents,{piConnected:false}),/unavailable.*draft/i);
});
test('multiple recipients require deliberate separate mode and retain owned stable IDs',()=>{
 const input={recipient_agent_ids:['pi','tormie'],mentions:[],dispatch_mode:'separate'};
 assert.deepEqual(authoredRecipients('Compare this',input,agents).recipients.map(x=>x.id),['pi','tormie']);
 assert.throws(()=>authoredRecipients('Compare this',{...input,dispatch_mode:'single'},agents));
});
