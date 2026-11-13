import { build } from 'esbuild';
await build({ entryPoints: ['apps/web/assistant-ui/bridge.tsx'], outfile: 'apps/web/assistant-ui.generated.mjs', bundle: true, format: 'esm', target: ['es2022'], jsx: 'automatic', minify: true, legalComments: 'eof', define: { 'process.env.NODE_ENV': '"production"' } });
console.log('Built local assistant-ui conversation.');
