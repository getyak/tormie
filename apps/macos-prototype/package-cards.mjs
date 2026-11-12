import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cardToolDefinitions } from '../../server/card-tools.mjs';
const destination=process.argv[2];
if(!destination)throw new Error('Provide the card catalog output path.');
writeFileSync(destination,JSON.stringify(cardToolDefinitions),{mode:0o644});
const skillDirectory=join(dirname(destination),'skills','tormie-card-insight');
mkdirSync(skillDirectory,{recursive:true});
copyFileSync(new URL('../../skills/tormie-card-insight/SKILL.md',import.meta.url),join(skillDirectory,'SKILL.md'));
