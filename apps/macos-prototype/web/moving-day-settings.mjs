const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function createReinstallPanel({request,nativeRequest,getState,isNative=false,prepareDraft=async()=>null}){
 let root=null,owner=null,summary=null,receipt=null,busy=false,returnFocus=null;
 const identity=()=>JSON.stringify([getState()?.workspaceKey,getState()?.account?.generation]);
 const current=()=>root&&identity()===owner;
 function close(){root?.remove();root=null;owner=null;receipt=null;returnFocus?.focus?.({preventScroll:true});}
 function say(text,error=false){if(!root)return;const node=root.querySelector('[role=status]');node.textContent=text;node.classList.toggle('error',error);}
 function render(){
  if(!current())return;
  const signed=Boolean(summary?.account);
  root.innerHTML='<section class="reinstall-sheet" role="dialog" aria-modal="true" aria-labelledby="reinstall-title"><button class="reinstall-close" aria-label="Close">×</button><img class="reinstall-buddy" src="/design/assets/tormie/rest.png" alt=""><p class="reinstall-kicker">This Mac · prepare for reinstall</p><h2 id="reinstall-title">Taking a little break?</h2><p>Choose what stays on this Mac.</p><section class="reinstall-choice keep"><div><h3>Keep my desk <small>Recommended</small></h3><p>Keep notes, drafts, your account and this Mac’s setup.<br>Remove the app and its managed terminal command.</p></div><button data-life="keep" class="primary" '+(!isNative||busy?'disabled':'')+'>Uninstall app, keep desk</button></section><details class="reinstall-fresh" '+(summary?.inspectionAvailable===false?'hidden':'')+'><summary>Start fresh on this Mac</summary><p>Export this desk before clearing it. Your account notes and connections stay in your account.</p><dl><div><dt>Local originals & drafts</dt><dd>'+Number(summary?.localOriginals||0)+' originals · '+Number(summary?.drafts||0)+' drafts</dd></div><div><dt>Local Agent conversations & artifacts</dt><dd>'+Number(summary?.conversations||0)+' conversations · '+Number(summary?.artifacts||0)+' artifacts</dd></div><div><dt>Unfinished work</dt><dd>'+Number(summary?.activeRuns||0)+' active · '+Number(summary?.pendingReceipts||0)+' receipts pending</dd></div><div><dt>Account notes, connections & Skills</dt><dd>Keep in account</dd></div><div><dt>External files & global Agent settings</dt><dd>Keep</dd></div></dl><div class="reinstall-actions"><button data-life="export" '+(!isNative||busy||summary?.exportAvailable===false?'disabled':'')+'>'+(receipt?'Export verified ✓':'Export this desk…')+'</button><button data-life="clear" class="danger" '+(!receipt||!signed||busy?'disabled':'')+'>Clear this Mac…</button></div><p class="reinstall-hint">Export and cleanup require a signed-in account. Local cleanup needs an online account check, acknowledged device sign-out and a verified archive. Uncertain tool effects must be reviewed first.</p></details><p role="status" aria-live="polite">'+(!isNative?'Open this page in the Mac app to export or uninstall.':summary?'Your desk stays unless you explicitly choose to clear it.':'Checking this desk…')+'</p></section>';
  root.querySelector('.reinstall-close').addEventListener('click',close);
  for(const b of root.querySelectorAll('[data-life]'))b.addEventListener('click',()=>void act(b.dataset.life));
 }
 async function act(action){
  if(!current()||busy)return;busy=true;root.querySelectorAll('[data-life]').forEach(b=>b.disabled=true);say(action==='export'?'Keeping a verified copy…':action==='clear'?'Review the native confirmation.':'Saving this desk before quitting…');
  try{
   const draft=action==='clear'?null:await prepareDraft();if(!current())return;
   const value=await nativeRequest({keep:'reinstallUninstall',export:'reinstallExport',clear:'reinstallClear'}[action],action==='clear'?{receipt}:(draft?{draft}:{}));
   if(!current())return;
   if(value?.cancelled){busy=false;render();say('Cancelled. Everything stays.');return;}
   if(!value||value.error)throw new Error(value?.error||'This action could not be confirmed. Everything stays.');
   if(action==='export'&&value.verified===true){receipt=value.receipt;busy=false;render();root.querySelector('details').open=true;say('Archive verified. Originals and local work are kept in your chosen folder.');}
   else if(action==='keep')say('Your desk is kept. Tormie is quitting to remove the app and its command.');
   else say('Local cleanup confirmed. Your account and verified archive are kept.');
  }catch(error){if(current()){busy=false;render();if(action!=='keep')root.querySelector('details').open=true;say(error.message,true);}}
 }
 return {
  async open(){
   close();returnFocus=document.activeElement;owner=identity();receipt=null;summary=null;busy=false;
   root=document.createElement('div');root.className='reinstall-panel';document.body.append(root);render();root.querySelector('.reinstall-close').focus();
   root.addEventListener('keydown',e=>{if(e.key==='Escape'&&!busy)close();if(e.key==='Tab'){const nodes=[...root.querySelectorAll('button:not(:disabled),summary')].filter(n=>n.getClientRects().length);if(!nodes.length)return;const a=nodes[0],z=nodes.at(-1);if(e.shiftKey&&document.activeElement===a){e.preventDefault();z.focus();}else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus();}}});
   try{summary=await request('lifecycle/inventory');if(current())render();}catch(error){if(current())say(error.message,true);}
  },observe(){if(root&&identity()!==owner)close();},close
 };
}
