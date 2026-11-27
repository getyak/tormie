#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { realpathSync, existsSync } from 'node:fs';
import { TormieClient } from '../../../packages/cli/client.mjs';
import { importFlomo } from '../../../packages/importer/index.mjs';
import { exportWorkspace } from './export.mjs';
import { runHarness } from './harness.mjs';
import { workspaceStatus } from '../../../packages/cli/workspace.mjs';
import { runKnowledgeCli, parseKnowledgeArgs } from './knowledge.mjs';
import { MacProfile } from './mac-profile.mjs';
import { CliError, errorResult, help } from './catalog.mjs';
import { cliDoctor, cliVersion } from './installation.mjs';

const display = Symbol('display');
const HELP = `Tormie CLI — local and remote account-scoped API client

Set TORMIE_API_URL and TORMIE_TOKEN in the process environment.
Global options: --base-url ORIGIN and --token-stdin (never a token argument).
Writes: --idempotency-key KEY (1–200 visible ASCII characters, no whitespace).
--version | doctor [--json]
auth login --email ADDRESS [--password-stdin] [--token-stdout]
auth session | auth logout
auth connect [--app PATH] [--base-url ORIGIN] [--expected-email ADDRESS]
auth status | auth disconnect (Mac read-only Keychain profile)
notes list [--limit 60] [--cursor VALUE] [--q TEXT]
notes read --id UUID | notes create --text TEXT [--tags TAG,TAG]
notes search --q TEXT
conversations list [--limit 10] [--cursor VALUE] | conversations search --q TEXT
conversations read --conversation-id UUID [--message-id UUID] [--offset N]
conversations create [--title TEXT]
messages list --conversation-id UUID [--cursor VALUE]
messages create --text TEXT [--conversation-id UUID] [--request-ai]
agent run --text TEXT [--conversation-id UUID]
agent status [--expected-user-id UUID] [--expected-email ADDRESS]
runs read --id UUID
connections catalog | connections list [--agent-id ID] [--q TEXT] [--offset N]
connections propose --preset-id ID [--agent-id ID] --idempotency-key KEY
connections propose --name NAME --url HTTPS_ENDPOINT --auth-type oauth --idempotency-key KEY
connections status --id UUID
tools propose --connection-id UUID --name TOOL --arguments JSON [--agent-id ID] --idempotency-key KEY
tokens list | tokens create --name NAME [--scopes records:read,messages:read]
tokens revoke --id UUID
import flomo --input ZIP [--timezone Asia/Shanghai] [--dry-run | --apply] [--batch-size 100]
export --output .private/exports/NEW-DIRECTORY
harness [--write] [--agent] | config | sync [--cursor 0]

Imports default to dry-run and print counts only. Apply preserves every duplicate.
Login reads TORMIE_PASSWORD or stdin; password arguments are not accepted.
--token-stdout returns a secret for process-environment capture; do not log it.
Agent and --request-ai calls may contact the configured AI provider.
Export requires a new private directory and includes original media and versions.
`;
export function parseArgs(args) {
  const words = []; const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const part = args[i];
    if (!part.startsWith('--')) { words.push(part); continue; }
    const name = part.slice(2);
    if (['dry-run', 'apply', 'password-stdin', 'token-stdin', 'token-stdout', 'request-ai', 'write', 'agent', 'help'].includes(name)) flags[name] = true;
    else { if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing --${name} value.`); flags[name] = args[++i]; }
  }
  return { words, flags };
}
function required(flags, name) { if (!flags[name]) throw new Error(`Provide --${name}.`); return flags[name]; }
function integer(value, fallback) { const n = value === undefined ? fallback : Number(value); if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('Page and batch limits must be 1–100.'); return n; }
export async function runCli(args, { client, stdin = process.stdin, profile = new MacProfile() } = {}) {
  if (args[0] === '--version') {
    if (args.length !== 1) throw new CliError('invalid_arguments', 'Use tormie --version.');
    const { version, build } = await cliVersion();
    return { [display]: version ? `tormie ${version} (${build ?? 'source'})\n` : 'tormie (version unavailable)\n' };
  }
  if (args[0] === 'doctor' || args[0] === '--json' && args[1] === 'doctor') {
    const { words, flags } = parseKnowledgeArgs(args);
    if (words.length !== 1 || Object.keys(flags).some(key => key !== 'json' && key !== 'help')) {
      throw new CliError('invalid_arguments', 'Use tormie doctor [--json].');
    }
    if (flags.help) return { help: help('doctor') };
    return cliDoctor();
  }
  let authIndex=0;while(args[authIndex]?.startsWith('--')){const option=args[authIndex].slice(2);authIndex+=option.includes('=')||['help','json'].includes(option)?1:2;}
  const parsed = args[authIndex]==='auth'&&['connect','status','disconnect'].includes(args[authIndex+1])?parseKnowledgeArgs(args):{words:[],flags:{}};
  if(parsed.words[0]==='auth'&&['connect','status','disconnect'].includes(parsed.words[1])&&!parsed.flags.help){
    if(parsed.words.length!==2||Object.keys(parsed.flags).some(key=>key!=='json'&&!(parsed.words[1]==='connect'?['app','base-url','expected-email','expected-user-id']:[]).includes(key)))throw new CliError('invalid_arguments','Use auth connect [--app PATH] [--base-url ORIGIN] [--expected-email ADDRESS].');
    if(parsed.words[1]==='status')return profile.status();
    if(parsed.words[1]==='disconnect')return profile.disconnect();
    return profile.connect(parsed.flags.app,{baseUrl:parsed.flags['base-url'],expectedUserId:parsed.flags['expected-user-id']??process.env.TORMIE_EXPECTED_USER_ID,expectedEmail:parsed.flags['expected-email']??process.env.TORMIE_EXPECTED_EMAIL});
  }
  const modern = await runKnowledgeCli(args, { client, stdin, profile, legacyHelp: HELP });
  if (modern.handled) return modern.result;
  const { words: [group, command], flags } = parseArgs(args);
  if (!group || flags.help || group === 'help') return { help: HELP };
  if (flags['token-stdin'] && flags['password-stdin']) throw new Error('Use stdin for either the bearer token or password.');
  let token = process.env.TORMIE_TOKEN;
  if (flags['token-stdin']) { const chunks = []; for await (const chunk of stdin) chunks.push(Buffer.from(chunk)); token = Buffer.concat(chunks).toString('utf8').trim(); }
  if(!client){const authority=group==='auth'&&command==='login'?{baseUrl:flags['base-url'],token}:await profile.authority({baseUrl:flags['base-url']??process.env.TORMIE_API_URL,token});client=new TormieClient(authority);client.expectedEmail=authority.expectedEmail;}
  const key = flags['idempotency-key'];
  if (group === 'config') return client.config();
  if (group === 'agent' && command === 'status') return workspaceStatus(client, { expectedUserId: flags['expected-user-id']??process.env.TORMIE_EXPECTED_USER_ID??client.expectedUserId, expectedEmail: flags['expected-email']??process.env.TORMIE_EXPECTED_EMAIL??client.expectedEmail });
  if (group === 'auth' && command === 'session') return client.session();
  if (group === 'auth' && command === 'logout') return client.request('/auth/logout', { method: 'POST', body: {}, key });
  if (group === 'auth' && command === 'login') {
    if (flags.password) throw new Error('Use TORMIE_PASSWORD or --password-stdin.');
    let password = process.env.TORMIE_PASSWORD;
    if (flags['password-stdin']) { const chunks = []; for await (const chunk of stdin) chunks.push(chunk); password = Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8').replace(/\r?\n$/, ''); }
    if (!password) throw new Error('Provide the password through TORMIE_PASSWORD or stdin.');
    const result = await client.login(required(flags, 'email'), password);
    if (flags['token-stdout']) { if (!result.access_token) throw new Error('This login did not return a CLI bearer session.'); return { secret: result.access_token }; }
    return { user: result.user, expires_at: result.expires_at ?? result.session?.expires_at, authenticated: Boolean(result.user), tokenReturned: false };
  }
  if (group === 'notes' && ['list', 'search'].includes(command)) return client.notes({ q: command === 'search' ? required(flags, 'q') : flags.q, cursor: flags.cursor, limit: integer(flags.limit, 60) });
  if (group === 'notes' && command === 'read') return client.note(required(flags, 'id'));
  if (group === 'notes' && command === 'create') return client.createNote({ text: required(flags, 'text'), tags: flags.tags?.split(',') ?? [] }, key);
  if(group==='conversations'&&['list','search','read'].includes(command)){
    const args={cursor:flags.cursor,limit:integer(flags.limit,10)};
    if(command==='search')args.query=required(flags,'q');
    if(command==='read')Object.assign(args,{conversation_id:required(flags,'conversation-id'),message_id:flags['message-id'],offset:flags.offset===undefined?undefined:Number(flags.offset)});
    try{return (await client.callConversationTool('tormie_conversations_'+command,args)).result;}
    catch(error){
      if(error.status===404&&command==='list'&&flags.cursor===undefined&&flags.limit===undefined)return client.conversations();
      throw error;
    }
  }
  if (group === 'conversations' && command === 'create') return client.createConversation(flags.title, key);
  if (group === 'messages' && command === 'list') return client.messages({ conversation_id: required(flags, 'conversation-id'), cursor: flags.cursor, limit: integer(flags.limit, 60) });
  if (group === 'messages' && command === 'create') return client.createMessage({ text: required(flags, 'text'), conversation_id: flags['conversation-id'], request_ai: Boolean(flags['request-ai']) }, key);
  if (group === 'agent' && command === 'run') return client.agentRun({ text: required(flags, 'text'), conversation_id: flags['conversation-id'], sources: [] }, key);
  if (group === 'runs' && command === 'read') return client.run(required(flags, 'id'));
  if(group==='connections'&&command==='catalog')return client.connectionCatalog();
  if(group==='connections'&&command==='list')return client.connections(flags['agent-id']||'tormie',Object.fromEntries([['query',flags.q],['connection_id',flags['connection-id']],['offset',flags.offset===undefined?undefined:Number(flags.offset)],['limit',flags.limit===undefined?undefined:integer(flags.limit,10)]].filter(([,value])=>value!==undefined)));
  if(group==='connections'&&command==='status')return client.connectionRequest(required(flags,'id'));
  if(group==='connections'&&command==='propose')return client.proposeConnection(Object.fromEntries([['agent_id',flags['agent-id']],['preset_id',flags['preset-id']],['name',flags.name],['url',flags.url],['auth_type',flags['auth-type']]].filter(([,value])=>value!==undefined)),required(flags,'idempotency-key'));
  if(group==='tools'&&command==='propose'){
    let args;try{args=JSON.parse(required(flags,'arguments'));}catch{throw new Error('Provide a JSON argument object.');}
    if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('Provide a JSON argument object.');
    return client.proposeTool({agent_id:flags['agent-id']||'tormie',connection_id:required(flags,'connection-id'),name:required(flags,'name'),arguments:args},required(flags,'idempotency-key'));
  }
  if (group === 'sync') return client.sync({ cursor: flags.cursor ?? '0', limit: integer(flags.limit, 100) });
  if (group === 'tokens' && command === 'list') return client.request('/tokens');
  if (group === 'tokens' && command === 'create') return client.request('/tokens', { method: 'POST', body: { name: required(flags, 'name'), scopes: flags.scopes?.split(',') ?? ['records:read', 'messages:read'], expires_in_days: Number(flags.days ?? 30) }, key });
  if (group === 'tokens' && command === 'revoke') return client.request(`/tokens/${encodeURIComponent(required(flags, 'id'))}`, { method: 'DELETE', key });
  if (group === 'import' && command === 'flomo') {
    if (flags.apply && flags['dry-run']) throw new Error('Choose either --apply or --dry-run.');
    return importFlomo(client, required(flags, 'input'), { timezone: flags.timezone ?? 'Asia/Shanghai', dryRun: !flags.apply, batchSize: integer(flags['batch-size'], 100) });
  }
  if (group === 'export') return exportWorkspace(client, required(flags, 'output'));
  if (group === 'harness') return runHarness(client, { write: Boolean(flags.write), callAgent: Boolean(flags.agent) });
  throw new Error('Unknown command. Run with --help.');
}
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const result = await runCli(process.argv.slice(2));
    process.stdout.write(result.secret !== undefined ? result.secret : result[display] ?? result.help ?? JSON.stringify(result) + '\n');
  } catch (error) {
    // Known messages contain no note bodies, paths from ZIPs or credentials.
    process.stderr.write(JSON.stringify(errorResult(error)) + '\n');
    process.exitCode = error instanceof CliError && error.status === 400 ? 2 : 1;
  }
}
