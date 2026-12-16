import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { readNotes } from './word-space-source.mjs';
import { wordStats } from '../packages/knowledge/word-stats.mjs';
import { renderWordSpace, wordTable } from '../packages/knowledge/word-space.mjs';

const {values} = parseArgs({options:{
  origin:{type:'string'}, email:{type:'string'}, 'user-id':{type:'string'},
  output:{type:'string'}, csv:{type:'string'}, zone:{type:'string'}, watch:{type:'string',multiple:true}
}});
if (!values.origin || !values.email || !values.output) {
  console.error('Use --origin URL --email EMAIL --output NEW_FILE.html [--user-id UUID] [--csv NEW_FILE.csv] [--zone IANA] [--watch TERM ...]');
  process.exitCode = 2;
} else {
  const records = await readNotes({ origin:values.origin, email:values.email, userId:values['user-id'],
    progress:(count,total) => console.error('Read %d of %d notes',count,total) });
  const stats = wordStats(records,{ timeZone:values.zone, watch:values.watch });
  const html = renderWordSpace(stats);
  if (html.length > 2_000_000) throw new Error('Snapshot exceeds the Library Page size.');
  await writeFile(values.output,html,{flag:'wx',mode:0o600});
  if (values.csv) await writeFile(values.csv,wordTable(stats),{flag:'wx',mode:0o600});
  console.log('Created a private snapshot from %d of %d notes.',stats.analyzed,stats.totals.visible);
}
