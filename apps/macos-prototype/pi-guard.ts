import { checkToolPath, canonicalPath } from './path-guard.mjs';
import { resolve } from 'node:path';

export default function (pi: any) {
  const root = process.env.TORMIE_PI_WORKSPACE;
  const skills = JSON.parse(process.env.TORMIE_PI_SKILLS || '[]');
  pi.on('tool_call', async (event: any) => {
    try {
      const reason = checkToolPath(root, event.toolName, event.input, skills);
      if (reason) return { block: true, reason };
      event.input.path = canonicalPath(resolve(root, event.input.path));
    } catch {
      return { block: true, reason: 'This path could not be verified.' };
    }
    return undefined;
  });
}
