import { dirname, join, relative } from 'node:path';
import { existsSync } from 'node:fs';

export const dshLinuxRelayPort = 8345;
export const dshLinuxRelay = `
import { createConnection, createServer } from 'node:net';

const relay = createServer(client => {
  const broker = createConnection('/attempt/broker.sock');
  client.on('error', () => broker.destroy());
  broker.on('error', () => client.destroy());
  client.on('close', () => broker.destroy());
  broker.on('close', () => client.destroy());
  client.pipe(broker);
  broker.pipe(client);
});

await new Promise((resolve, reject) => {
  relay.once('error', reject);
  relay.listen(${dshLinuxRelayPort}, '127.0.0.1', resolve);
});
relay.unref();
`;

// This mounts only the pinned dependency tree, exact Node executable, system
// libraries and this attempt's private directory. The host broker has no TCP
// listener on Linux. The namespace reaches it through its one named socket.
export function dshLinuxCommand({ node, bin, directory }) {
  const dependencies = dirname(dirname(dirname(dirname(bin))));
  const entry = '/runtime/node_modules/' + relative(dependencies, bin);
  const libraries = ['/lib', '/lib64', '/usr/lib', '/usr/lib64']
    .filter(path => existsSync(path))
    .flatMap(path => ['--ro-bind', path, path]);
  return {
    command: '/usr/bin/bwrap',
    args: ['--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--new-session', '--cap-drop', 'ALL',
      ...libraries, '--dev', '/dev', '--ro-bind', node, '/runtime/node',
      '--ro-bind', dependencies, '/runtime/node_modules', '--bind', directory, '/attempt',
      '--remount-ro', '/', '--chdir', '/attempt', '--', '/runtime/node', '--import', '/attempt/relay.mjs', entry,
      '--profile', 'sdk-minimal', '--patch', '/attempt/profile.json'],
    directory: '/attempt',
    socket: join(directory, 'broker.sock')
  };
}
