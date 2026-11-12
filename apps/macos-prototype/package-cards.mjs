import { writeFileSync } from 'node:fs';
import { cardToolDefinitions } from '../../server/card-tools.mjs';
const destination=process.argv[2];
if(!destination)throw new Error('Provide the card catalog output path.');
writeFileSync(destination,JSON.stringify(cardToolDefinitions),{mode:0o644});
