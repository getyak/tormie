// Only trusted preset IDs select brand assets. Neither a display name nor a
// user-provided endpoint can load a remote image or impersonate a provider.
const providers=new Set(['notion','linear','github','gmail','deepwiki','context7']);
const skills=new Map([
 ['decision journal','journal'],['enrich note','enrich'],['audio to action','audio'],
 ['transcript polisher','polish'],['clarity','clarity'],['writer','writer'],
]);
export const pluginFiles=[...providers,...Array.from(skills.values(),key=>'skill-'+key)];
const palette=[
 ['#dcf2ea','#347762','#67b999'],['#e6eafb','#424e92','#8590d5'],
 ['#fce8d9','#a5512f','#f09754'],['#f0e4fa','#764292','#b88bd4'],
 ['#e1effa','#326492','#6cadde'],['#e9f2d8','#4f6c35','#98b857'],
];

function customArt(name,skill){
 let seed=2166136261;
 for(const byte of new TextEncoder().encode(name))seed=Math.imul(seed^byte,16777619)>>>0;
 const [paper,ink,light]=palette[seed%palette.length];
 const mark=skill
  ? `<g transform="rotate(${seed&1?9:-9} 20 20)"><rect x="8" y="7" width="20" height="26" rx="3" fill="${light}"/><path fill="${ink}" d="M13 8h12l7 7v17H13z"/><path fill="white" opacity=".64" d="M25 8v7h7z"/><path stroke="white" stroke-width="2" stroke-linecap="round" d="M18 20h9m-9 5h${4+seed%6}"/></g>`
  : [0,1,2,3].map(i=>{
    const round=(seed>>>(i+7))&1;
    return `<rect x="${8+13*(i%2)}" y="${8+13*(i>>1)}" width="11" height="11" rx="${round?5.5:2.5}" fill="${(seed>>>(16+i))&1?light:ink}"/>`;
   }).join('');
 return `<svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" fill="${paper}"/>${mark}</svg>`;
}

function artwork(key,name,skill){
 const source=key==='managed'?'/design/assets/tormie/idle.png':key?'/assets/plugins/'+key+'.png':null;
 const image=source?`<img width="40" height="40" src="${source}" alt="">`:customArt(name,skill);
 return `<span class="${skill?'method-mark':'unified-app-mark'}" data-app-icon="${key||'custom'}" aria-hidden="true">${image}</span>`;
}

export function pluginMark({id,name}){
 const key=id==='context7-public'?'context7':id;
 return artwork(providers.has(key)||key==='managed'?key:null,String(name??'').trim().toLowerCase(),false);
}

export function skillSymbol(name){
 const label=String(name??'').trim().toLowerCase();
 const key=skills.get(label);
 return artwork(key?'skill-'+key:null,label,true);
}
