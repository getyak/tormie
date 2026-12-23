import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';
const tr=key=>activeTranslator()(key);

// Closing the entire pane always goes back to Notes. Only nested views
// have a separate leading control that returns to the mounted discussion.
export function labelDiscussionClose(control,t,mode){
  const key=mode==='draft'?'writing.close':mode==='main'?'chat.closeMainChat':null;
  control.setAttribute('aria-label',t(key||'chat.backNote'));
  control.title=t(key||'chat.closeDiscussion')+' (Esc)';
}
export function discussionClose(t,onClose,mode){
  const control=document.createElement('button');
  control.type='button';
  control.className='discussion-close';
  control.innerHTML=icon('close',17);
  labelDiscussionClose(control,t,mode);
  control.onclick=onClose;
  return control;
}

// Layout belongs to the Notes workspace. Keep the same dialog, editor and
// conversation mounted when the available width changes.
const splitAt = 800, minPane = 320, maxPane = 520, minNotes = 420;
const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;

export function mountCompanion({slot, dialog, options, close, preferred}) {
  const frame = slot.parentElement;
  const notes = frame.querySelector(':scope > .records-pane');
  const session = crypto.randomUUID();
  const width = preferred.width;
  const originalWidth = frame.clientWidth;
  const canGrow = options.source === 'macos' && options.discussionWindow &&
    originalWidth >= minNotes && originalWidth < splitAt && originalWidth + width >= splitAt;
  const backdrop = document.createElement('button');
  backdrop.type = 'button';
  backdrop.className = 'companion-backdrop';
  backdrop.tabIndex = -1;
  backdrop.setAttribute('aria-label', tr('desktop.dismissPanel'));
  backdrop.onpointerdown = event => event.preventDefault();
  backdrop.onclick = close;
  const divider = document.createElement('div');
  divider.className = 'companion-divider';
  divider.tabIndex = 0;
  divider.setAttribute('role','separator');
  divider.setAttribute('aria-label',tr('desktop.discussionWidth'));
  divider.setAttribute('aria-orientation','vertical');
  divider.setAttribute('aria-valuemin',String(minPane));
  slot.prepend(backdrop, divider);
  let growing = !!canGrow, borrowed = false, leaving, disposed = false, drag, covered = false;
  const limit = () => Math.min(maxPane, frame.clientWidth - minNotes);
  const measure = () => Math.max(minPane, Math.min(limit(), preferred.width));
  function layout() {
    if (disposed || leaving) return;
    const drawer = !growing && frame.clientWidth < splitAt;
    const full = drawer && frame.clientWidth - preferred.width < 104;
    const size = growing ? width : full ? frame.clientWidth : drawer ? preferred.width : measure();
    // Put the grid state on its owner. WKWebView can keep a stale :has()
    // match after a pointer click removes a hovered descendant dialog.
    frame.dataset.cardDiscussionLayout = drawer ? 'drawer' : 'split';
    frame.toggleAttribute('data-companion-full', full);
    backdrop.hidden = !drawer;
    divider.hidden = drawer || growing;
    divider.setAttribute('aria-valuemax',String(limit()));
    divider.setAttribute('aria-valuenow',String(size));
    frame.style.setProperty('--companion-width',size+'px');
    // A covered editor must not receive keystrokes via its old focus.
    if (drawer && notes && !notes.inert) {
      const coveredFocus = notes.contains(document.activeElement);
      notes.inert = covered = true;
      if (coveredFocus) {
        const destination=dialog.querySelector('.discussion-agent-heading .agent-inspector-close')
          || dialog.querySelector('.discussion-inspection > header button')
          || dialog.querySelector('.account-conversation-heading[tabindex],.conversation-back') || dialog.querySelector('[data-workspace-close]');
        destination?.focus({preventScroll:true});
      }
    } else if (!drawer && covered) {
      notes.inert = covered = false;
    }
  }
  function resize(next) {
    if (divider.hidden || leaving) return;
    preferred.width = Math.max(minPane,Math.min(limit(),Math.round(next)));
    layout();
  }
  divider.onpointerdown = event => {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, x:event.clientX, width:measure()};
  };
  divider.onpointermove = event => {
    if (drag?.id === event.pointerId) resize(drag.width + drag.x - event.clientX);
  };
  divider.onlostpointercapture = () => { drag = null; };
  divider.ondblclick = () => resize(360);
  divider.onkeydown = event => {
    const next = {ArrowLeft:measure()+16, ArrowRight:measure()-16, Home:minPane, End:limit()}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    resize(next);
  };
  const resizeWindow = async opening => {
    // A retired native workspace may no longer deliver its acknowledgement.
    let timer;
    try {
      const reply = await Promise.race([
        options.discussionWindow({session, opening, width}),
        new Promise(resolve => { timer = setTimeout(resolve, 1200); })
      ]);
      return reply?.ok === true;
    } catch { return false; }
    finally { clearTimeout(timer); }
  };
  const restore = options.rememberNotesPosition?.();
  if (growing) {
    options.holdSidebarDrawer?.(true);
    frame.style.setProperty('--companion-notes',originalWidth+'px');
    frame.style.setProperty('--companion-viewport',innerWidth+'px');
  }
  layout();
  const ready = growing ? resizeWindow(true).then(changed => {
    borrowed = changed;
    growing = false;
    if (disposed) return;
    frame.style.removeProperty('--companion-notes');
    if (!changed) {
      options.holdSidebarDrawer?.(false);
      frame.style.removeProperty('--companion-viewport');
    }
    layout();
  }) : Promise.resolve();
  requestAnimationFrame(()=>{ if (!disposed && !leaving) restore?.(); });

  function leave() {
    return leaving ??= ready.then(async () => {
      if (borrowed) {
        if (frame.clientWidth === originalWidth + width)
          frame.style.setProperty('--companion-notes',originalWidth+'px');
        await resizeWindow(false);
      } else if (dialog.open && motion() && dialog.isConnected) {
        const drawer = frame.dataset.cardDiscussionLayout === 'drawer';
        const slide = dialog.animate([{opacity:1,transform:'none'},
          {opacity:0,transform:drawer?'translateX(100%)':'translateX(14px)'}],
          {duration:180,easing:'ease-in',fill:'forwards'});
        await slide.finished.catch(()=>{});
        slide.cancel();
      }
    });
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    delete frame.dataset.cardDiscussionLayout;
    delete frame.dataset.companionFull;
    if (!leaving && canGrow) void ready.then(()=>{ if (borrowed) void resizeWindow(false); });
    if (canGrow) options.holdSidebarDrawer?.(false);
    if (covered) notes.inert = false;
    backdrop.remove();
    divider.remove();
    frame.style.removeProperty('--companion-width');
    frame.style.removeProperty('--companion-viewport');
    frame.style.removeProperty('--companion-notes');
  }
  return {layout, leave, dispose};
}
