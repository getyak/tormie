#!/usr/bin/env node
import { writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
if (process.argv.includes('--version')) { console.log('0.87.1-test'); process.exit(0); }
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
let input = ''; let pending = false; let model = 'fixture-model';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  input += chunk; let index;
  while ((index = input.indexOf('\n')) >= 0) {
    const command = JSON.parse(input.slice(0, index)); input = input.slice(index + 1);
    const response = data => emit({ type: 'response', id: command.id, command: command.type, success: true, data });
    if (command.type === 'get_state') {
      const initializing = process.argv.includes('--session-dir');
      const delay = initializing ? Number(process.env.TORMIE_FAKE_PI_INIT_DELAY_MS || 180) : 0;
      if(initializing && process.env.TORMIE_FAKE_PI_INIT_DELAY_MS)writeFileSync(join(process.cwd(),'.fixture-initializing.json'),JSON.stringify({pid:process.pid}));
      setTimeout(() => response({ sessionId: 'fixture-session', sessionFile: join(process.cwd(), '.fixture-session.jsonl'), model: { provider: 'fixture', id: 'fixture-model', name: 'Fixture model' } }), delay);
    }
    else if (command.type === 'get_available_models') response({ models: [{ provider: 'fixture', id: 'fixture-model', name: 'Fixture model' }, { provider: 'fixture', id: 'fixture-alt', name: 'Alternate fixture' }] });
    else if (command.type === 'set_model') {
      const marker = join(process.cwd(), '.fixture-model-failed-once');
      if (command.modelId === 'fixture-alt' && !existsSync(marker)) { writeFileSync(marker, 'failed'); emit({ type: 'response', id: command.id, command: command.type, success: false, error: 'Synthetic model selection failure' }); }
      else { model = command.modelId; response(); }
    }
    else if (command.type === 'prompt') {
      appendFileSync(join(process.cwd(), '.fixture-prompts.log'), model + '\n');
      appendFileSync(join(process.cwd(), '.fixture-full-prompts.log'), JSON.stringify(command.message) + '\n');
      response(); pending = true; emit({ type: 'agent_start' });
      if (command.message.includes('MCP_FIXTURE')) {
        const runId = /^\[Tormie run: ([a-f\d-]{36})\]\n/.exec(command.message)?.[1];
        const service = JSON.parse(process.env.TORMIE_PI_SERVICES || '[]')[0];
        void fetch(process.env.TORMIE_TOOL_BROKER_URL, { method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.TORMIE_TOOL_BROKER_TOKEN},body:JSON.stringify({runId,callId:'fixture-'+runId,connectionId:service?.id,name:'reading_hint',arguments:{minutes:20}})}).then(async response=>{
          const result=await response.json();emit({type:'message_end',message:{role:'assistant',stopReason:response.ok?'stop':'error',content:[{type:'text',text:response.ok?result.content[0].text:result.error}]}});emit({type:'agent_settled'});pending=false;
        }).catch(()=>{emit({type:'message_end',message:{role:'assistant',stopReason:'error',content:[]}});emit({type:'agent_settled'});pending=false;});
        continue;
      }

      const failure = command.message.includes('FAIL'); const wait = command.message.includes('WAIT');
      setTimeout(() => {
        if (!pending) return;
        if (!failure || command.message.includes('FAIL_AFTER_WRITE')) {
          const path = join(process.cwd(), 'fixture-result.md');
          emit({ type: 'tool_execution_start', toolName: 'write', toolCallId: 'write-1', args: { path, content: '# A plan\n\nSynthetic output.\n' } });
          writeFileSync(path, '# A plan\n\nSynthetic output.\n');
          emit({ type: 'tool_execution_end', toolName: 'write', toolCallId: 'write-1', isError: false, result: { content: [] } });
        }
        if (wait) return;
        emit({ type: 'message_end', message: { role: 'assistant', stopReason: failure ? 'error' : 'stop', content: failure ? [] : [{ type: 'text', text: 'A useful plan is saved. Unicode line separator: \u2028 kept in one record.' }] } });
        emit({ type: 'agent_end' });
        setTimeout(() => { if (pending) { pending = false; emit({ type: 'agent_settled' }); } }, 90);
      }, 70);
    } else if (command.type === 'abort') {
      response(); setTimeout(() => { pending = false; emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'aborted', content: [{ type: 'text', text: 'Partial work retained.' }] } }); emit({ type: 'agent_settled' }); }, 100);
    } else response();
  }
});
process.stdin.on('end', () => process.exit(0));
