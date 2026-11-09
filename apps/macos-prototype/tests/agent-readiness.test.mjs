import test from 'node:test';
import assert from 'node:assert/strict';
import { agentReadiness, harnessPresentation } from '../web/agent-readiness.mjs';

test('installed or connected does not imply a verified reply', () => {
  const agent = { id: 'a', revision: 2, enabled: true };
  assert.equal(agentReadiness(agent, {}).text, 'Needs connection');
  assert.equal(agentReadiness(agent, { connected: true }).text, 'Ready to try');
  assert.equal(harnessPresentation({ kind: 'codex', installed: true, status: 'detected' }, { connected: true }).text, 'Found on this Mac');
});

test('evidence belongs to the current Agent revision and never masks a later failure or lost connection', () => {
  const agent = { id: 'a', revision: 2, enabled: true };
  const runs = [{ agentId: 'b', agentRevision: 2, status: 'completed' }, { agentId: 'a', agentRevision: 1, status: 'completed' }];
  assert.equal(agentReadiness(agent, { connected: true }, runs).replies, 0);
  runs.push({ agentId: 'a', agentRevision: 2, status: 'completed', finishedAt: '2026-11-09T12:00:00Z' });
  assert.equal(agentReadiness(agent, { connected: true }, runs).text, 'Last reply succeeded');
  runs.push({ agentId: 'a', agentRevision: 2, status: 'failed' });
  assert.equal(agentReadiness(agent, { connected: true }, runs).text, 'Last try needs attention');
  const disconnected = agentReadiness(agent, { connected: false }, runs);
  assert.equal(disconnected.text, 'Needs connection'); assert.equal(disconnected.replies, 1);
  assert.equal(agentReadiness({ ...agent, enabled: false }, { connected: true }, runs).text, 'Paused');
});

test('editing or pausing never hides an earlier run that can still be working', () => {
  const agent = { id: 'a', revision: 2, enabled: true };
  const runs = [{ agentId: 'a', agentRevision: 1, status: 'running' }];
  assert.equal(agentReadiness(agent, { connected: true }, runs).text, 'Working with earlier setup');
  runs[0].status = 'cancel_requested';
  assert.equal(agentReadiness({ ...agent, enabled: false }, { connected: true }, runs).text, 'Stopping…');
});

test('the built-in account Agent is independent of local Pi availability',()=>{
 const agent={id:'tormie',kind:'tormie',revision:1,enabled:true,accountSetup:{status:'ready'}};
 assert.equal(agentReadiness(agent,{connected:false,checking:true}).text,'Account connected');
 assert.equal(agentReadiness({...agent,accountSetup:{status:'unavailable'}},{connected:true}).text,'Needs account connection');
});
