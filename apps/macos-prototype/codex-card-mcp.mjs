import {createConnection} from 'node:net';

// This process has no broker or account token. Only the owning invocation's
// private socket path is supplied by the isolated Codex MCP configuration.
const socket=createConnection(process.argv[2]||'');
const stop=()=>{socket.destroy();process.stdin.destroy();};
socket.on('connect',()=>{process.stdin.pipe(socket);socket.pipe(process.stdout);});
socket.on('error',()=>{process.exitCode=1;stop();});
socket.on('close',()=>{process.stdin.destroy();});
process.stdin.on('error',stop);process.stdout.on('error',stop);
process.on('SIGTERM',stop);process.on('SIGINT',stop);
