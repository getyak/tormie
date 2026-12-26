import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { cardToolDefinitions } from '../../server/card-tools.mjs';
import { installCardConnection } from '../../apps/macos-prototype/card-connection.mjs';
import * as library from '../../apps/macos-prototype/capability-library.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-insight-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const store={directory,data:{agents:[{id:'a',name:'Reader',revision:1,tools:[],skillPaths:[]}],threads:[],runs:[]},require(collection,id){return this.data[collection].find(value=>value.id===id);}};
 library.initializeCapabilities(store);return store;
}

test('the insight method gives literal inline source syntax while retaining inspection and save boundaries',()=>{
 const source=readFileSync(join(root,'skills/tormie-card-insight/SKILL.md'),'utf8');
 assert.ok(source.includes('[short label](#tormie-source/UUID/VERSION/COORDINATE)'));
 assert.match(source,/original_text.*derived_transcript/);
 assert.match(source,/each material.*claim.*nearby/i);
 assert.match(source,/only.*supplied exact.*successful.*read/i);
 assert.match(source,/search.*group.*not.*inspected evidence/i);
 assert.match(source,/hash.*receipt.*not.*URL/i);
 assert.match(source,/eight actual calls/);
 assert.match(source,/exact-content review/);
 assert.match(source,/model arguments cannot supply review authority/);
});

test('built-in insight is discoverable without changing any Agent permissions',t=>{
 const store=fixture(t),before=structuredClone(store.data.agents);
 installCardConnection(store,cardToolDefinitions);installCardConnection(store,cardToolDefinitions);
 const insight=library.publicLibrary(store).skills.find(skill=>skill.id==='card-insight');
 assert.ok(insight,'Card insight must appear in Library');
 assert.equal(insight.kind,'instruction');assert.equal(insight.version,1);
 assert.equal(store.data.capabilityLibrary.skills.filter(skill=>skill.id==='card-insight').length,1);
 assert.deepEqual(insight.requires,['tormie-cards']);assert.deepEqual(store.data.agents,before);
 assert.deepEqual(insight.usedBy,[]);
});

test('insight selection needs a separate grant and frozen versions survive user edits and reinstall',t=>{
 const store=fixture(t);installCardConnection(store,cardToolDefinitions);
 const insight=library.publicLibrary(store).skills.find(skill=>skill.id==='card-insight');assert.ok(insight);
 library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[{id:'card-insight',version:1,enabled:true}],connections:[]});
 assert.throws(()=>library.freezeCapabilities(store,store.data.agents[0]),/connection|Choose/i);
 library.setAgentCapabilities(store,'a',{expectedRevision:store.data.agents[0].revision,skills:[{id:'card-insight',version:1,enabled:true}],connections:[{id:'tormie-cards',tools:['tormie_notes_read'],autoApprovedTools:[],scope:'selected'}]});
 const profile=library.freezeCapabilities(store,store.data.agents[0]),frozenText=readFileSync(profile.skillPaths[0],'utf8');
 library.updateSkill(store,'card-insight',{expectedVersion:1,name:'My insight',description:'My method',instructions:'Keep my own method.',requires:['tormie-cards']});
 const saved=structuredClone(store.data.capabilityLibrary.skills),agent=structuredClone(store.data.agents[0]);
 installCardConnection(store,cardToolDefinitions);
 assert.deepEqual(store.data.capabilityLibrary.skills,saved);assert.deepEqual(store.data.agents[0],agent);
 assert.equal(library.agentAbilities(store,store.data.agents[0]).skills[0].version,1);
 assert.equal(library.agentAbilities(store,store.data.agents[0]).skills[0].latestVersion,2);
 assert.equal(readFileSync(profile.skillPaths[0],'utf8'),frozenText);
 assert.equal(profile.capabilitySnapshot.skills[0].instructions,insight.instructions);
});

test('card package installs self-contained insight in an isolated app with no repository fallback',async t=>{
 const store=fixture(t),prototype=join(store.directory,'Contents/Resources/prototype'),catalog=join(prototype,'card-tool-catalog.json');
 cpSync(join(root,'apps/macos-prototype'),prototype,{recursive:true,filter:source=>source===join(root,'apps/macos-prototype')||/(?:card-connection|invocation-profile)\.mjs$/.test(source)});
 // Match the shared module location installed by packageMacCli in a real bundle.
 cpSync(join(root,'packages/knowledge/library-stats.mjs'),join(store.directory,'Contents/packages/knowledge/library-stats.mjs'));
 execFileSync(process.execPath,[join(root,'apps/macos-prototype/package-shared-capabilities.mjs'),join(store.directory,'Contents/packages/capabilities')]);
 execFileSync(process.execPath,[join(root,'apps/macos-prototype/package-cards.mjs'),catalog]);
 const packaged=await import(pathToFileURL(join(prototype,'card-connection.mjs')).href);
 const definitions=await packaged.loadCardCatalog();assert.deepEqual(definitions,cardToolDefinitions);
 packaged.installCardConnection(store,definitions);
 const insight=library.publicLibrary(store).skills.find(skill=>skill.id==='card-insight');assert.ok(insight);
 const original=readFileSync(join(root,'skills/tormie-card-insight/SKILL.md'),'utf8');
 assert.equal(readFileSync(join(prototype,'skills/tormie-card-insight/SKILL.md'),'utf8'),original);
 assert.equal(insight.instructions,original.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim());
 // The stored instruction body is the complete artifact; Library execution has no resource resolver.
 const imported=library.importSkill(store,join(prototype,'skills/tormie-card-insight/SKILL.md'));
 assert.equal(imported.instructions,insight.instructions);
});
