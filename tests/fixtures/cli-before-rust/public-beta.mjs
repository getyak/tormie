#!/usr/bin/env node
import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {access, realpath, stat} from 'node:fs/promises';
import {delimiter, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import manifest from '../../../packages/public-cli/package.json' with {type: 'json'};
import {createKnowledgeClient, describe, developerUrl, errorOutput, inputSchema, invalid, origin} from '../../../packages/public-cli/knowledge.mjs';

const version = manifest.version;
const entry = fileURLToPath(import.meta.url);
const mcpEntry = fileURLToPath(new URL('./mcp.mjs', import.meta.url));
const maxInput = 64 * 1024;
const help = `Tormie CLI — read and cite your notes

  tormie setup [--open]                    Follow the Web authorization steps
  tormie auth status                       Verify workspace and grant
  tormie search --query "smaller experiment" --limit 5
  tormie read --input-stdin                 Read one exact source or a batch
  tormie schema search|read                Print the machine-readable schema
  tormie doctor [--json]                   Inspect the local installation
  tormie mcp config                        Show local MCP launch settings
  tormie --version

For exact reads, pass a search item's read_args as JSON on stdin.
For help setting up a scoped credential, run tormie setup.
`;

const setup = `1. Sign in to Tormie Web and open Developer access.
   ${developerUrl}
2. Create a separate knowledge-read token for this terminal. Put it in your host
   secret store and inject TORMIE_TOKEN into the Tormie process.
3. Set TORMIE_EXPECTED_USER_ID to the displayed workspace UUID.
4. Run tormie auth status, then tormie search --query "smaller experiment".

You can revoke this token in Developer access.
`;

const commandHelp = {
  setup: 'tormie setup [--open]\nGet the authorization steps, or open Developer access in your browser.',
  auth: 'tormie auth status\nVerify your configured workspace, grant and expiry.',
  search: 'tormie search --query TEXT [--limit 1–20] [--cursor CURSOR]\nUse the returned read_args to read an exact source. Follow next_cursor for the next result page.',
  read: 'tormie read --input-stdin\nPass a search result’s read_args or a JSON object containing requests. See tormie schema read.',
  doctor: 'tormie doctor [--json]\nInspect the local executable and PATH without signing in.',
  mcp: 'tormie mcp config\nPrint a local launch command and the names of the required environment variables.',
};
const json = value => `${JSON.stringify(value)}\n`;
const is = (args, ...words) => args.length === words.length && words.every((word, i) => args[i] === word);

async function doctor(env) {
  const executable = await realpath(entry);
  let pathHit = null;
  for (const directory of env.PATH?.split(delimiter) ?? []) {
    const command = resolve(directory, 'tormie');
    try {
      await access(command, constants.X_OK);
      if (!(await stat(command)).isFile()) continue;
      pathHit = {command, target: await realpath(command)};
      break;
    } catch { /* Skip a nonexecutable or stale PATH entry. */ }
  }
  const state = !pathHit ? 'missing' : pathHit.target === executable ? 'ready' : 'shadowed';
  const next = {
    ready: 'Run tormie setup to connect your workspace.',
    missing: 'Add your npm binary directory to PATH or use npm exec with the exact package version.',
    shadowed: 'Run type -a tormie and select the intended CLI by absolute path.',
  };
  return {schema_version: 1, version, channel: 'npm-beta', executable, node: process.versions.node, platform: process.platform, arch: process.arch, origin, path: {state, hit: pathHit}, next_action: next[state]};
}

async function readStdin(stdin) {
  if (stdin.isTTY) throw invalid('Pipe a JSON object into tormie read --input-stdin.');
  const chunks = [];
  let size = 0;
  for await (const data of stdin) {
    const chunk = Buffer.from(data);
    size += chunk.length;
    if (size > maxInput) throw invalid('Use a JSON input of at most 64 KiB.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
  } catch {
    throw invalid('Provide one UTF-8 JSON object on stdin.');
  }
}

function searchInput(args) {
  const input = {};
  const fields = {'--query': 'query', '--limit': 'limit', '--cursor': 'cursor'};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    const field = Object.hasOwn(fields, flag) && fields[flag];
    if (!field || Object.hasOwn(input, field) || !value || value.startsWith('--')) {
      throw invalid('Use tormie search --query TEXT [--limit 1–20] [--cursor CURSOR].');
    }
    if (field === 'limit' && !/^\d{1,2}$/.test(value)) throw invalid('Use a search limit from 1 to 20.');
    input[field] = field === 'limit' ? Number(value) : value;
  }
  if (!input.query?.trim()) throw invalid('Provide a search query using --query TEXT.');
  return input;
}

async function openDeveloperPage() {
  const commands = {darwin: '/usr/bin/open', linux: 'xdg-open'};
  const command = commands[process.platform];
  if (!command) throw invalid(`Open ${developerUrl} in your browser.`);
  try {
    await promisify(execFile)(command, [developerUrl], {timeout: 5000, maxBuffer: 8192});
  } catch {
    throw invalid(`Open ${developerUrl} in your browser.`);
  }
}

export async function runCli(args, {env = process.env, stdin = process.stdin, fetchImpl = fetch} = {}) {
  if (!args.length || is(args, '--help') || is(args, 'help')) return help;
  if (args.length === 2 && (args[0] === 'help' || args[1] === '--help')) {
    const command = args[0] === 'help' ? args[1] : args[0];
    if (!Object.hasOwn(commandHelp, command)) throw invalid('Run tormie --help for available commands.');
    return `${commandHelp[command]}\n`;
  }
  if (is(args, '--version')) return `tormie ${version} (npm beta)\n`;
  if (is(args, 'setup') || is(args, 'setup', '--open')) {
    if (args.length === 2) await openDeveloperPage();
    return setup;
  }
  if (is(args, 'doctor') || is(args, 'doctor', '--json')) {
    const info = await doctor(env);
    return args.length === 2 ? json(info) : `Tormie ${info.version} · ${info.channel}\n${info.executable}\nPATH: ${info.path.state}\n${info.next_action}\n`;
  }
  if (is(args, 'mcp', 'config')) {
    return json({command: process.execPath, args: [mcpEntry], required_environment: ['TORMIE_TOKEN', 'TORMIE_EXPECTED_USER_ID']});
  }
  if (is(args, 'schema', 'search') || is(args, 'schema', 'read')) return json(describe(args[1]));
  if (is(args, 'auth', 'status') || is(args, 'agent', 'status')) {
    return json(await createKnowledgeClient(env, fetchImpl).status());
  }
  const [command, ...flags] = args;
  if (command !== 'search' && !is(args, 'read', '--input-stdin')) throw invalid('Run tormie --help for available commands.');
  const input = command === 'search' ? searchInput(flags) : await readStdin(stdin);
  const validated = inputSchema(command).safeParse(input);
  if (!validated.success) throw invalid(`Check the expected input with tormie schema ${command}.`);
  const client = createKnowledgeClient(env, fetchImpl);
  await client.status();
  return json(await client.read(command, validated.data));
}

if (process.argv[1] && pathToFileURL(await realpath(process.argv[1])).href === import.meta.url) {
  try {
    process.stdout.write(await runCli(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(json(errorOutput(error)));
    process.exitCode = error.exitCode ?? 1;
  }
}
