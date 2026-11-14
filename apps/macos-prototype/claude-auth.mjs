import {readFileSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';
// Authentication is separate from the vendor's instructions, hooks and tools.
// Read only documented user-level environment settings; never execute helpers.
const keys=['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','ANTHROPIC_MODEL','CLAUDE_CODE_OAUTH_TOKEN'];
const authKeys=['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN'];
export const claudeHasAuthority=env=>[...authKeys,'ANTHROPIC_BASE_URL'].some(key=>Object.hasOwn(env,key));
const unavailable=()=>new Error('The selected Claude authentication settings are invalid. Check the vendor login configuration before retrying.');
function document(path){
 try{if(!statSync(path).isFile()||statSync(path).size>65536)throw unavailable();const bytes=readFileSync(path);if(bytes.length>65536)throw unavailable();const value=JSON.parse(bytes);if(!value||typeof value!=='object'||Array.isArray(value))throw unavailable();return value;}
 catch(error){if(error.code==='ENOENT')return {};throw unavailable();}
}
const valid=value=>typeof value==='string'&&value.length<=8192&&!/[\0\r\n]/.test(value);
export function claudeAuthEnvironment({env=process.env,home=homedir()}={}){
 const directory=env.CLAUDE_CONFIG_DIR??join(home,'.claude');
 if(typeof directory!=='string'||!isAbsolute(directory))return {};
 // An explicit credential/origin selects the whole transport authority. Do not
 // combine it with another profile's credentials or endpoint.
 for(const key of keys)if(Object.hasOwn(env,key)&&!valid(env[key]))throw unavailable();
 if(claudeHasAuthority(env))return Object.fromEntries(keys.filter(key=>Object.hasOwn(env,key)&&valid(env[key])).map(key=>[key,env[key]]));
 const settings=document(join(directory,'settings.json')),configured=settings.env??{},result={};
 if(Object.hasOwn(settings,'env')&&(!settings.env||typeof settings.env!=='object'||Array.isArray(settings.env)))throw unavailable();
 for(const key of keys)if(Object.hasOwn(configured,key)&&!valid(configured[key]))throw unavailable();
 for(const key of keys){const value=Object.hasOwn(env,key)?env[key]:configured?.[key];if(valid(value))result[key]=value;}
 // Explicitly empty auth is an explicit override, not a reason to try another identity.
 if(!authKeys.some(key=>Object.hasOwn(env,key)||Object.hasOwn(result,key))){const legacy=document(join(directory,'config.json'));if(Object.hasOwn(legacy,'primaryApiKey')){if(!valid(legacy.primaryApiKey))throw unavailable();if(legacy.primaryApiKey)result.ANTHROPIC_API_KEY=legacy.primaryApiKey;}}
 return result;
}
