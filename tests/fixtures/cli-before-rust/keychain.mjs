import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {CliError} from './catalog.mjs';
export class KeychainVault {
 constructor(executable=fileURLToPath(new URL('./TormieCliVault',import.meta.url)),service='com.cubxxw.tormie.cli.profile.v1'){this.executable=executable;this.service=service;}
 async operation(action,value){
  if(!existsSync(this.executable))throw new CliError('keychain_unavailable','The signed Mac Keychain helper is unavailable.','Use the CLI bundled with Tormie, or run the Mac CLI installer.',503);
  return new Promise((resolve,reject)=>{
   const child=spawn(this.executable,[],{stdio:['pipe','pipe','ignore'],shell:false});let bytes=0,output=[],ended=false;
   const fail=()=>{if(ended)return;ended=true;clearTimeout(timer);child.kill('SIGTERM');reject(new CliError('keychain_unavailable','The system Keychain could not complete this request.','Unlock the Mac Keychain and retry the explicit connection.',503));};
   const timer=setTimeout(fail,120000);
   child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>131072)fail();else output.push(chunk);});child.stdin.on('error',fail);child.once('error',fail);
   child.once('close',code=>{if(ended)return;try{if(code!==0)throw Error();const result=JSON.parse(Buffer.concat(output));if(result.ok!==true)throw Error();ended=true;clearTimeout(timer);resolve(result.value??null);}catch{fail();}});
   child.stdin.end(JSON.stringify({action,service:this.service,...(value===undefined?{}:{value})}));
  });
 }
 read(){return this.operation('read');}save(value){return this.operation('save',value);}clear(){return this.operation('clear');}
}
export function defaultVault(){return process.platform==='darwin'&&existsSync(fileURLToPath(new URL('./TormieCliVault',import.meta.url)))?new KeychainVault():null;}
