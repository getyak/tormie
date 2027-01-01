// Build only the public application graph. No account, server or environment data.
import {build,transform} from 'esbuild';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {workspaceStyles,desktopStyles} from '../apps/web/shell-styles.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex').slice(0,20);
const here = fileURLToPath(new URL('../',import.meta.url));
export async function buildWebShell(root=here) {
  const web=join(root,'apps/web'), out=join(web,'optimized');
  const read=name=>readFile(join(web,name),'utf8');
  let html=await read('index.html');
  const assets=new Map();
  const add=(name,bytes)=>{assets.set(name,bytes);return '/'+name;};
  const hashed=(name,ext,bytes)=>add(name+'-'+digest(bytes)+'.'+ext,bytes);
  const opening=hashed('opening','webp',await readFile(join(root,'design/assets/tormie/opening.webp')));
  const poses={};
  for(const name of ['idle','wave']){
    const bytes=await sharp(join(root,'design/assets/tormie/'+name+'.png'))
      .resize({width:432,withoutEnlargement:true}).webp({quality:92,alphaQuality:100}).toBuffer();
    poses[name]=hashed(name,'webp',bytes);
  }
  const initial=[...html.matchAll(/<link [^>]*data-opening-style href="([^"]+)">/g)].map(m=>m[1].replace(/^\//,''));
  const styles=[...new Set([...initial,'record-trash.css',...workspaceStyles,...desktopStyles])];
  const bundleStyles=async styles=>build({
    stdin:{contents:styles.map(file=>'@import "/'+file+'";').join('\n'),resolveDir:web,loader:'css'},
    bundle:true,write:false,minify:true,legalComments:'inline',plugins:[{
      name:'public-styles',setup(b){
        b.onResolve({filter:/^\/.*\.css$/},({path})=>({path:join(path.startsWith('/design/')?root:web,path)}));
        b.onResolve({filter:/^\/design\/assets\/tormie\/wave\.png$/},()=>({path:poses.wave,external:true}));
        b.onResolve({filter:/\.webp$/},({path})=>({path:'/'+basename(path),external:true}));
      }
    }]
  });
  const sheet=hashed('notes','css',(await bundleStyles(styles)).outputFiles[0].contents);
  const urls={'/design/assets/tormie/opening.webp':opening};
  for(const file of ['account-settings','account-records','account-conversation','agent-workspace']){
    const path='/'+file+'.css';
    urls[path]=hashed(file,'css',(await bundleStyles([path.slice(1)])).outputFiles[0].contents);
  }
  // Preserve vendor bytes, including license notices, and defer until writing.
  for(const file of ['index.css','index.min.js','js/lute/lute.min.js','js/i18n/en_US.js']){
    const path='/vendor/vditor/dist/'+file;
    const label=basename(file).split('.')[0].replace('_','-');
    urls[path]=hashed('editor-'+label,file.split('.').pop(),await readFile(join(here,'node_modules/vditor/dist',file)));
  }
  const chat=hashed('conversation','js',await readFile(join(web,'assistant-ui.generated.mjs')));
  const compiled=await build({
    define:{TORMIE_WEB_ASSETS:JSON.stringify(urls)},
    absWorkingDir:root,nodePaths:[join(here,'node_modules')],entryPoints:['apps/web/workspace.mjs'],outdir:out,write:false,
    bundle:true,splitting:true,format:'esm',target:'es2022',minify:true,metafile:true,
    legalComments:'inline',entryNames:'[name]-[hash]',chunkNames:'part-[hash]',
    plugins:[{name:'browser-dependencies',setup(b){
      b.onResolve({filter:/assistant-ui\.generated\.mjs$/},()=>({path:chat,external:true}));
      b.onLoad({filter:/workspace-markdown\.mjs$/},async()=>({
        contents:(await read('workspace-markdown.mjs')).replace(/const \{ default: MarkdownIt \} = .*?;/,"import MarkdownIt from 'markdown-it/browser';")
      }));
      b.onLoad({filter:/agent-identity\.mjs$/},async()=>({
        contents:(await read('agent-identity.mjs')).replace('/design/assets/tormie/idle.png',opening)
      }));
    }}]
  });
  const outputs=compiled.metafile.outputs;
  const eager=new Set();
  function preload(path){
    if(eager.has(path))return;
    eager.add(path);
    for(const item of outputs[path].imports)if(!item.external&&item.kind==='import-statement')preload(item.path);
  }
  let entry;
  for(const [path,meta] of Object.entries(outputs)){
    if(meta.entryPoint==='apps/web/workspace.mjs')entry='/'+basename(path);
    if(['apps/web/workspace.mjs','apps/web/browser-desktop-entry.mjs'].includes(meta.entryPoint))preload(path);
  }
  for(const file of compiled.outputFiles)add(basename(file.path),file.contents);
  if(!entry || !initial.length || !eager.size)throw Error('Missing Web entry assets');
  // Inline the small discovery client so it never waits for a module round trip.
  const bootstrap=await build({
    absWorkingDir:root,entryPoints:['apps/web/boot.js'],write:false,bundle:true,
    format:'iife',target:'es2022',minify:true,plugins:[{name:'shell-entry',setup(b){
      b.onResolve({filter:/^\.\/workspace\.mjs$/},()=>({path:entry,external:true}));
    }}]
  });
  const boot=bootstrap.outputFiles[0].text;
  const companion=(await transform(await read('companion.js'),{minify:true,define:{TORMIE_POSES:JSON.stringify(poses)}})).code;
  const preloads=[...eager].map(path=>'<link rel="modulepreload" href="/'+basename(path)+'">').join('');
  html=html.replaceAll('/design/assets/tormie/opening.webp',opening)
    .replace(/<link rel="modulepreload" [^>]*>/g,'')
    .replace(/<link [^>]*data-opening-style [^>]*>/g,'')
    .replace('</head>',()=>'<script id="startup-boot">'+boot+'</script><link rel="stylesheet" media="print" fetchpriority="high" data-opening-style data-record-trash-styles data-bundled-styles="'+styles.join(' ')+'" href="'+sheet+'">'+preloads+'</head>')
    .replace(/<script src="\/companion.js".*?<\/script><script id="startup-boot".*?<\/script>/,()=>'<script>'+companion+'</script>');
  if(html.includes('src="boot.js"'))throw Error('Unexpected Web boot markup');
  const core=[sheet,opening,...[...eager].map(path=>'/'+basename(path))];
  const version=digest(html+JSON.stringify([...assets.keys()])+await read('sw.js'));
  const warm=[chat,...Object.entries(urls).filter(([path])=>path.startsWith('/vendor/vditor/')&&!path.includes('/lute/')).map(([,path])=>path)];
  const worker=(await read('sw.js')).replace('const RELEASE=null;',()=> 'const RELEASE='+JSON.stringify({core,warm,assets:[...assets.keys()].map(name=>'/'+name)})+';')
    .replace(/const CACHE=PREFIX\+'[^']+';/,"const CACHE=PREFIX+'"+version+"';");
  if(!worker.includes('const RELEASE={')||!worker.includes(version))throw Error('Missing versioned Web worker');
  await mkdir(out);
  const files=new Map([...assets,['index.html',html],['sw.js',worker],['assets.json',JSON.stringify([...assets.keys()])]]);
  for(const [file,bytes] of files)await writeFile(join(out,file),bytes,{flag:'wx'});
  return [...files.keys()].map(file=>'apps/web/optimized/'+file);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(await buildWebShell());
