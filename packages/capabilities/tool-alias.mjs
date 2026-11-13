import {createHash} from 'node:crypto';
// Connection identity is part of the alias; two upstream tools named search can
// never silently overwrite each other. The bridge rejects any hash collision.
export function capabilityToolAlias(connectionId,name) {
 if(typeof connectionId!=='string'||!connectionId||typeof name!=='string'||!name)throw new Error('A tool needs its exact connection and name.');
 if(connectionId==='tormie-cards'&&/^tormie_[a-z_]+$/.test(name)&&name.length<=64)return name;
 const label=name.replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,20)||'tool';
 return 't_'+label+'_'+createHash('sha256').update(JSON.stringify([connectionId,name])).digest('hex').slice(0,40);
}
