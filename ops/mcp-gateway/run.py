#!/usr/bin/env python3
"""Run the pinned, private Docker MCP Gateway without exposing its credential."""
import os
from pathlib import Path

root = Path(os.environ.get('TORMIE_MCP_ROOT', str(Path.home() / 'Services/tormie-mcp')))
key = root / 'config/gateway-token'
if key.is_symlink() or not key.is_file() or key.stat().st_mode & 0o077:
    raise SystemExit('Gateway credential must be an owner-private regular file.')
token = key.read_text().strip()
if len(token) < 32 or any(c.isspace() for c in token):
    raise SystemExit('Gateway credential is invalid.')
env = dict(os.environ)
env.update({
    'MCP_GATEWAY_AUTH_TOKEN': token,
    'DOCKER_CONFIG': str(root / 'docker'),
    'DOCKER_HOST': 'unix://' + str(Path.home() / '.colima/default/docker.sock'),
    'DOCKER_MCP_IN_CONTAINER': '1',
    'PATH': str(Path.home() / '.local/bin') + ':/usr/bin:/bin:/usr/sbin:/sbin',
})
binary = root / 'bin/docker-mcp-v0.44.3'
args = [str(binary), 'gateway', 'run', '--transport=streaming', '--host=127.0.0.1',
        '--port=4184', '--servers=time', '--catalog=tormie-core.yaml',
        '--tools=time:get_current_time', '--tools=time:convert_time',
        '--cpus=1', '--memory=256Mb', '--block-network=true',
        '--log-calls=false', '--verbose=false',
        '--secrets=' + str(root / 'config/empty.env')]
os.execve(binary, args, env)
