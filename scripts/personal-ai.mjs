// The launcher never reads an API key from argv, environment, or the workspace.
import { spawnSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { configuration } from '../server/config.mjs';

const providers = {
  deepseek: { url:'https://api.deepseek.com/models', model:'deepseek-flash', key:'DEEPSEEK_API_KEY', setting:'DEEPSEEK_MODEL' },
  openrouter: { url:'https://openrouter.ai/api/v1/key', model:'deepseek/deepseek-v4-flash', key:'OPENROUTER_API_KEY', setting:'TORMIE_AI_MODEL' }
};
function validKey(value) {
  // Keep the Keychain interpreter input a single literal argument.
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._~-]{7,511}$/.test(value);
}
function validChoice(value) {
  return value && Object.hasOwn(providers,value.provider) && /^[a-f0-9]{32}$/.test(value.account);
}

export function macVault(root) {
  const service = 'com.tormie.personal.ai.' + createHash('sha256').update(root).digest('hex').slice(0,24);
  function run(args, input) {
    const result = spawnSync('/usr/bin/security',args,{ input, encoding:'utf8',
      stdio:[input ? 'pipe' : 'ignore', input ? 'ignore' : 'pipe', 'ignore'] });
    return result.status === 0 ? (result.stdout || '').trim() : null;
  }
  return {
    get(account) { return run(['find-generic-password','-s',service,'-a',account,'-w']); },
    put(account,key) {
      if (!validKey(key) || !/^[a-f0-9]{32}$/.test(account)) return false;
      // Reading from a pipe keeps the secret out of the process list and shell history.
      return run(['-i'],'add-generic-password -s '+service+' -a '+account+' -w '+key+'\n') !== null
        && this.get(account) === key;
    },
    remove(account) { return run(['delete-generic-password','-s',service,'-a',account]) !== null; }
  };
}

export async function verifyProvider(provider, key, fetchImpl = fetch) {
  if (!Object.hasOwn(providers,provider) || !validKey(key)) return 'invalid';
  const target = providers[provider];
  try {
    const response = await fetchImpl(target.url,{redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{authorization:'Bearer '+key}});
    if (!response.ok) return [401,403].includes(response.status) ? 'invalid' : 'network';
    const {data} = await response.json();
    const ready = provider === 'deepseek'
      ? Array.isArray(data) && data.some(item=>item.id === target.model)
      : typeof data?.label === 'string' && data.label.length > 0;
    return ready ? 'ready' : 'unavailable';
  } catch { return 'network'; }
}

function macDialog(provider,issue) {
  const path = name=>fileURLToPath(new URL(name,import.meta.url));
  const result = spawnSync('/usr/bin/osascript',['-l','JavaScript',path('./personal-ai-dialog.js'),
    path('../design/assets/tormie/app-icon.png'),provider,issue],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  if (result.status === 0) {
    try { return JSON.parse(result.stdout); } catch {}
  }
  return null;
}

export function personalAI({root,read,write,vault=macVault(root),dialog=macDialog,
  interactive=process.platform==='darwin' && !process.env.TORMIE_HEADLESS,verify=verifyProvider,log=console.log}) {
  const reminder = 'AI replies are optional. Run node scripts/self-host.mjs ai on your Mac to set up a key.';
  function choice() {
    try {
      const stored = JSON.parse(read('ai.json'));
      return validChoice(stored) || stored?.provider === 'none' ? stored : null;
    } catch { return null; }
  }
  function commit(previous,next) {
    try { write('ai.json',JSON.stringify(next)); }
    catch {
      if (validChoice(next)) vault.remove(next.account);
      throw new Error('Could not save AI preferences. Check workspace permissions.');
    }
    if (validChoice(previous) && !vault.remove(previous.account)) {
      log('The previous key is inactive. Check Keychain Access to remove the old com.tormie.personal.ai item.');
    }
  }
  async function setup(mode = 'offer') {
    const previous = choice();
    if (mode==='off') {
      commit(previous,{provider:'none'});
      log('AI replies turned off. Notes and pairing are unchanged.');
      return false;
    }
    if (mode==='offer' && previous) return;
    if (!interactive) { log(reminder); return; }
    let issue = '', provider = previous?.provider || 'none';
    while (true) {
      const result = dialog(provider,issue);
      if (!result) { log('Unable to open the private Mac dialog. '+reminder); return; }
      if (result.skip) {
        if (!previous) commit(previous,{provider:'none'});
        log(previous && validChoice(previous) ? 'Kept the current provider.' : reminder);
        return;
      }
      provider = result.provider;
      const key = result.key?.trim();
      issue = await verify(provider,key);
      if (issue !== 'ready') continue;
      const account = randomBytes(16).toString('hex');
      if (!vault.put(account,key)) { vault.remove(account); issue='keychain'; continue; }
      commit(previous,{provider,account});
      log('Key verified and saved to the Mac login keychain. Review AI processing on your iPhone before chatting.');
      return true;
    }
  }
  let loaded;
  function reload(config) {
    const current = choice();
    const revision = JSON.stringify(current);
    if (revision === loaded) return;
    const values = {};
    if (validChoice(current)) {
      const key = vault.get(current.account);
      if (validKey(key)) {
        const target = providers[current.provider];
        values.TORMIE_AI_PROVIDER = current.provider;
        values[target.key] = key;
        values[target.setting] = target.model;
      } else log('Keychain unavailable. Notes still work. Unlock the Mac and run node scripts/self-host.mjs ai.');
    }
    // Library holds this object by reference. Change all provider fields together
    // in a single synchronous step, clearing credentials even on a failed restore.
    const next = configuration(values).ai;
    for (const field of Object.keys(config.ai)) if (!(field in next)) delete config.ai[field];
    Object.assign(config.ai,next);
    loaded = revision;
  }
  return {setup,reload};
}
