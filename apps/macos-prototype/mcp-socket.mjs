import {ReadBuffer,serializeMessage} from '@modelcontextprotocol/sdk/shared/stdio.js';

export class SocketTransport {
 constructor(socket,onDelivered=()=>{}){this.socket=socket;this.onDelivered=onDelivered;this.buffer=new ReadBuffer({maxBufferSize:65536});}
 async start(){this.socket.on('data',chunk=>{try{this.buffer.append(chunk);let message;while((message=this.buffer.readMessage())!==null)this.onmessage?.(message);}catch{this.onerror?.(new Error('The capability request could not be read.'));this.socket.destroy();}});this.socket.on('error',()=>this.onerror?.(new Error('The capability transport disconnected.')));this.socket.on('close',()=>{this.buffer.clear();this.onclose?.();});}
 async send(message){if(this.socket.destroyed)throw new Error('This capability transport stopped.');const frame=serializeMessage(message);if(Buffer.byteLength(frame)>4*1024*1024)throw new Error('This capability result is too large.');await new Promise((resolve,reject)=>this.socket.write(frame,error=>error?reject(new Error('The capability result could not be delivered.')):resolve()));this.onDelivered(message);}
 async close(){this.socket.destroy();}
}
