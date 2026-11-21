import test from 'node:test';
import assert from 'node:assert/strict';
import { tormieProfile, agentIdentity, agentAvatar } from '../web/tormie-agent-ui.mjs';
const agent={id:'tormie',kind:'tormie',name:'Tormie',enabled:true,model:'Account model',accountSetup:{version:4,status:'ready',skills:[{name:'Read gently',enabled:true}],memoryCount:0}};
test('the built-in profile distinguishes shared configuration from local grants and exposes no Pi setup controls',()=>{
 const html=tormieProfile(agent,[],'overview');assert.match(html,/Your account/);assert.match(html,/Read gently/);assert.match(html,/Refresh account setup/);assert.ok(!html.includes('Edit setup'));assert.ok(!html.includes('Save abilities'));assert.ok(!html.includes('On My Mac'));
 assert.equal(agentIdentity(agent),'Tormie · Your account');assert.equal(agentIdentity({kind:'pi'}),'Pi · On My Mac');assert.match(agentAvatar(agent),/idle\.png/);
});
test('shared profile metadata and reply versions remain escaped and distinct',()=>{
 const html=tormieProfile({...agent,name:'<script>bad</script>'},[{status:'completed',accountSpaceVersion:2}],'activity');assert.ok(!html.includes('<script>'));assert.match(html,/Account setup v2/);assert.match(html,/&lt;script&gt;/);
});

test('a signed-in Mac profile offers the explicit account conversation',()=>{
 assert.match(tormieProfile(agent,[],'overview',null,true),/data-action="open-tormie-conversation"/);
 assert.doesNotMatch(tormieProfile(agent,[],'overview'),/data-action="open-tormie-conversation"/);
});
