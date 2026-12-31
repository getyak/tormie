import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'packages/public-cli';
const allowedInputs = new Set([
  `${source}/mcp.mjs`,
  `${source}/package.json`,
  `${source}/knowledge.mjs`,
  'packages/cli/client.mjs',
  'packages/knowledge/card-schema.mjs',
  'packages/knowledge/collection-tools.mjs',
  'packages/knowledge/library-tools.mjs',
  'packages/knowledge/page-tools.mjs',
  'packages/conversation-tools/contract.mjs',
  'apps/web/retrieval-concepts.mjs',
  'apps/web/retrieval-simplified.mjs',
  'apps/web/retrieval-time.mjs',
  'packages/mcp/budget.mjs',
  'packages/mcp/knowledge-tools.mjs',
  'packages/mcp/reading-tools.mjs',
  `${source}/scoped-mcp.mjs`,
]);

// Keep both public distributions on the same audited module set.
export async function buildPublicMcp(stage) {
  const {metafile} = await build({
    absWorkingDir: root,
    entryPoints: {mcp: `${source}/mcp.mjs`},
    outdir: stage,
    outExtension: {'.js': '.mjs'},
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    target: 'node22',
    metafile: true,
    legalComments: 'eof',
    footer: {js: '// Includes modified OpenCC dictionary data from opencc-data via opencc-js (Apache-2.0). See LICENSE.'},
    sourcemap: false,
  });
  for (const path of Object.keys(metafile.inputs)) {
    if (!allowedInputs.has(path.replaceAll('\\', '/'))) throw new Error(`Unexpected public CLI input: ${path}`);
  }
}
