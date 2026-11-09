import { realpathSync, existsSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';

export function canonicalPath(input) {
  let current = resolve(input);
  const tail = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) throw new Error('No existing parent');
    tail.unshift(current.slice(parent.length + (parent === '/' ? 0 : 1)));
    current = parent;
  }
  return resolve(realpathSync(current), ...tail);
}

export function inWorkspace(root, target) {
  const r = relative(canonicalPath(root), canonicalPath(target));
  return !isAbsolute(r) && r !== '..' && !r.startsWith('../');
}

export function validateWorkspace(workspace, dataRoot, runtimeRoot, allowedWorkspaces = resolve(dataRoot, 'workspaces')) {
  if (inWorkspace(workspace, dataRoot) || inWorkspace(workspace, runtimeRoot) || inWorkspace(runtimeRoot, workspace)) return 'Choose a dedicated folder outside the prototype’s data and runtime.';
  if (inWorkspace(dataRoot, workspace) && (!inWorkspace(allowedWorkspaces, workspace) || canonicalPath(workspace) === canonicalPath(allowedWorkspaces))) return 'Choose a dedicated workspace, not prototype storage.';
  return null;
}

export function recordTags(text) {
  return new Set(Array.from(String(text).matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu), match => match[1].toLowerCase()));
}

export function checkToolPath(root, tool, input, skills = []) {
  if (!['read', 'write', 'edit'].includes(tool)) return 'This tool is not enabled for this Agent.';
  if (typeof input?.path !== 'string' || !input.path) return 'A file path is required.';
  // Pi expands these forms before executing a tool. Accept ordinary paths only,
  // then the extension replaces them with the verified canonical absolute path.
  if (/^[~@]|^file:/i.test(input.path) || /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/u.test(input.path)) return 'Use an ordinary path within this Agent’s workspace.';
  const lexical = relative(resolve(root), resolve(root, input.path));
  if (tool !== 'read' && lexical.split('/').some(part => part.startsWith('.tormie'))) return 'Original input snapshots cannot be changed.';
  const target = canonicalPath(resolve(root, input.path));
  if (/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/u.test(target)) return 'This path uses spaces Pi would normalize. Choose another path.';
  const skillRead = tool === 'read' && skills.some(file => canonicalPath(file) === target);
  if (!inWorkspace(root, target) && !skillRead) return 'Choose a file in this Agent’s workspace.';
  if (tool === 'read' && !existsSync(target)) return 'This file does not exist at the verified path.';
  const rel = relative(canonicalPath(root), target);
  if (tool !== 'read' && rel.split('/').some(part => part.startsWith('.tormie'))) return 'Original input snapshots cannot be changed.';
  return null;
}

export async function authorizeToolPath({root,tool,input,skills=[],authorize}) {
 const original=typeof input?.path==='string'?input.path:null;
 const reason=checkToolPath(root,tool,{...input,path:original},skills);if(reason)return {reason};
 await authorize?.();
 // Bind one canonical target after the asynchronous authority check. Never
 // resolve the original alias again after validating a different target.
 const path=canonicalPath(resolve(root,original));
 const finalReason=checkToolPath(root,tool,{...input,path},skills);
 return finalReason?{reason:finalReason}:{path};
}
