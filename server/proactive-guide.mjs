import {readFileSync} from 'node:fs';

const section = heading => new RegExp('^##[ \\t]+'+heading+'[ \\t]*\\r?$(?:\\n(?!#{1,2}[ \\t])[^\\n]*)*','gim');
const proactive = section('Proactive Mode');
const writing = section('Writing Companion');
export function writingGuide(markdown){
  return markdown.replace(proactive,'').replace(reflection,'');
}
const reflection = section('Deep Reflection');

// Owner input for these actions stays out of the ordinary chat instructions.
export function chatGuide(markdown) {
  return reviewGuide(markdown).replace(proactive, '');
}
export function reviewGuide(markdown) {
  return markdown.replace(reflection, '').replace(writing, '');
}
export function reflectionGuide(markdown) {
  return (markdown.match(reflection) || []).join('\n').trim();
}

const starters = new Map();
function seed(spaces, user, heading, name) {
  const current = spaces.get(user);
  if (current.prompt.match(heading)) return;
  if (!starters.has(name)) starters.set(name, readFileSync(new URL('./templates/'+name+'.md', import.meta.url), 'utf8'));
  const prompt = (current.prompt ? current.prompt + (current.prompt.endsWith('\n') ? '\n' : '\n\n') : '') + starters.get(name);
  const next = {...current, prompt, updated_at:new Date().toISOString(), version:current.version+1};
  // A full owner file takes precedence over inserting the starter text.
  if (Buffer.byteLength(prompt) <= 12000 && Buffer.byteLength(JSON.stringify(next)) <= 120000)
    spaces.persist(user, 'tormie', next);
}

export function seedReviewGuide(spaces, user) {
  seed(spaces,user,proactive,'proactive');
}

// Manual exploration can precede onboarding, or happen with Proactive Mode off.
// Store the installation receipt independently of the user's editable text.
export function seedReflectionGuide(spaces, user) {
  const receipt=spaces.store.db.prepare('INSERT OR IGNORE INTO reflection_guides(user_id) VALUES(?)').run(user);
  if(receipt.changes)seed(spaces,user,reflection,'deep-reflection');
}
