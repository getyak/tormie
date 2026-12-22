const search=document.querySelector('input[type=search]');
const status=document.querySelector('[role=status]');
const entries=Array.from(document.querySelectorAll('aside nav a'),link=>{
  const section=document.querySelector(link.hash);
  return {link,section,text:section.textContent.toLowerCase()};
});
function update(){
  const words=search.value.trim().toLowerCase().split(/\s+/);
  const visible=entries.filter(({link,section,text})=>{
    const match=words.every(word=>text.includes(word));
    section.hidden=link.hidden=!match;
    return match;
  });
  status.hidden=!search.value.trim();
  status.textContent=visible.length?`${visible.length} matching guide${visible.length===1?'':'s'}`:'No matches. Try “iPhone”, “flomo” or “sync”.';
  highlight();
}
function highlight(){
  const visible=entries.filter(e=>!e.section.hidden);
  const last=window.scrollY+innerHeight>=document.documentElement.scrollHeight-2;
  const active=last?visible.at(-1):visible.findLast(e=>e.section.getBoundingClientRect().top<=110)??visible[0];
  for(const entry of entries){
    if(entry===active)entry.link.setAttribute('aria-current','location');
    else entry.link.removeAttribute('aria-current');
  }
}
search.parentElement.hidden=false;
search.addEventListener('input',()=>{update();window.scrollTo(0,0);});
for(const {link} of entries)link.addEventListener('click',()=>{
  search.value='';
  update();
});
window.addEventListener('hashchange',()=>{
  search.value='';
  update();
  entries.find(e=>e.link.hash===location.hash)?.section.scrollIntoView();
});
window.addEventListener('scroll',highlight,{passive:true});
update();
