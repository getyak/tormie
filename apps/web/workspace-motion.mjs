// Presentation only. Callers commit view, focus and data changes synchronously.
// No record cloning, storage, artificial waits or input locks belong here.
const active = new WeakMap();
const activeNodes = new Set();
const dialogs = new WeakMap();
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const visible = node => !!(node?.isConnected && !node.hidden && node.getClientRects().length);
const rect = node => {
  if (!visible(node)) return null;
  const { left, top, width, height } = node.getBoundingClientRect();
  return [left, top, width, height].every(Number.isFinite) && width > 0 && height > 0 ? { left, top, width, height } : null;
};
const presentation = node => {
  const style = getComputedStyle(node);
  return { transform: style.transform, opacity: style.opacity };
};

// A critically damped response sampled to a finite 320ms settle. No overshoot.
// WAAPI handles compositor interpolation; cancellation reads presentation first.
const response = t => 1 - (1 + 8 * t) * Math.exp(-8 * t);
const spring = `linear(${Array.from({ length: 21 }, (_, index) => `${(response(index / 20) / response(1)).toFixed(5)} ${index * 5}%`).join(', ')})`;

function cancel(node, completed = false) {
  const entry = active.get(node);
  if (!entry) return;
  active.delete(node); activeNodes.delete(node);
  delete node.dataset.motionPhase;
  entry.animation.cancel();
  entry.resolve(completed);
}

function animate(node, start, end, { duration = 320, phase = 'enter', complete } = {}) {
  cancel(node);
  if (!visible(node) || reduced?.matches || typeof node.animate !== 'function') {
    complete?.();
    return Promise.resolve(true);
  }
  return new Promise(resolve => {
    // Just the two endpoints are interpolated by the sampled spring's monotonic
    // response curve. The browser never animates width, height, blur or grid.
    const animation = node.animate([start, end], { duration, easing: spring, fill: 'both' });
    const entry = { animation, resolve, complete };
    active.set(node, entry); activeNodes.add(node);
    node.dataset.motionPhase = phase;
    animation.finished.then(() => {
      if (active.get(node) !== entry) return;
      active.delete(node); activeNodes.delete(node);
      delete node.dataset.motionPhase;
      complete?.();
      animation.cancel();
      resolve(true);
    }, () => {
      if (active.get(node) !== entry) return;
      active.delete(node); activeNodes.delete(node);
      delete node.dataset.motionPhase;
      resolve(false);
    });
  });
}

function captureLayout(nodes) {
  const list = nodes?.querySelectorAll ? [...nodes.querySelectorAll('.records-pane, .companion-pane')] : [...(nodes || [])];
  // Batch every read before cancellation or the caller's layout mutation.
  const before = new Map(list.filter(Boolean).map(node => [node, { rect: rect(node), style: visible(node) ? presentation(node) : null }]));
  list.forEach(node => cancel(node));
  return before;
}

function animateLayout(before, { direction = 1 } = {}) {
  if (!before) return Promise.resolve([]);
  const measurements = [...before].map(([node, previous]) => [node, previous, rect(node)]);
  return Promise.all(measurements.map(([node, previous, after]) => {
    if (!after) { cancel(node); return false; }
    const end = presentation(node);
    if (!previous.rect) return animate(node, { transform: `translateX(${direction < 0 ? -22 : 22}px)`, opacity: .65 }, end, { phase: 'surface' });
    const x = previous.rect.left - after.left, y = previous.rect.top - after.top;
    const resized = Math.abs(previous.rect.width - after.width) > 1 || Math.abs(previous.rect.height - after.height) > 1;
    const interrupted = previous.style?.opacity !== end.opacity;
    if (Math.abs(x) < .5 && Math.abs(y) < .5 && !resized && !interrupted) return false;
    // Reflow once at the final width; translating the actual pane preserves its
    // position without stretching its type or making a fake copy of the text.
    const base = end.transform === 'none' ? '' : end.transform;
    return animate(node, { transform: `translate(${x}px, ${y}px) ${base}`, opacity: interrupted ? previous.style.opacity : resized ? .88 : end.opacity }, end, { phase: 'layout', duration: 340 });
  }));
}

function anchoredEntry(node, trigger, direction = 1) {
  const target = rect(node), source = rect(trigger);
  if (!target) return { transform: 'none', opacity: 1 };
  if (!source) return { transform: `translateX(${direction < 0 ? -18 : 18}px)`, opacity: .6 };
  const x = source.left + source.width / 2 - target.left;
  const y = source.top + source.height / 2 - target.top;
  // The actual trigger sets the origin and direction. A button is not presented
  // as if it contained the destination's text; there is no invented shared body.
  node.style.transformOrigin = `${clamp(x, 0, target.width)}px ${clamp(y, 0, target.height)}px`;
  return { transform: `translate(${clamp((x - target.width / 2) * .08, -24, 24)}px, ${clamp((y - target.height / 2) * .08, -24, 24)}px) scale(.985)`, opacity: .45 };
}

function transitionSurface(from, to, { direction = 1, trigger } = {}) {
  if (from && from !== to) cancel(from);
  if (!visible(to)) { if (to) cancel(to); return Promise.resolve(false); }
  const current = active.has(to) ? presentation(to) : null;
  cancel(to);
  const end = presentation(to);
  return animate(to, current || anchoredEntry(to, trigger, direction), end, { phase: 'surface' });
}

function exitSurface(node, { direction = 1 } = {}) {
  if (!visible(node)) { if (node) cancel(node); return Promise.resolve(true); }
  const current = presentation(node);
  return animate(node, current, { transform: `translateX(${direction < 0 ? -20 : 20}px)`, opacity: 0 }, { phase: 'surface-exit', duration: 240 });
}

function openDialog(dialog, trigger = document.activeElement) {
  let context = dialogs.get(dialog);
  if (!context) {
    context = {};
    dialogs.set(dialog, context);
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(dialog); });
    dialog.addEventListener('close', () => {
      // A native close event can be queued while the owner reopens the dialog.
      if (!dialog.open) { cancel(dialog); context.open = false; }
    });
  }
  // Loading → loaded content in an already open dialog keeps the user's source
  // and its current entrance. Reopening a closing dialog follows the branch below.
  if (context.open && dialog.open) return Promise.resolve(true);
  const current = active.has(dialog) && dialog.open ? presentation(dialog) : null;
  cancel(dialog);
  if (!dialog.open) dialog.showModal();
  context.open = true;
  const end = presentation(dialog);
  if (!current || !context.entry) context.entry = anchoredEntry(dialog, trigger);
  return animate(dialog, current || context.entry, end, { phase: 'dialog-enter' });
}

function closeDialog(dialog) {
  if (!dialog?.open) { if (dialog) cancel(dialog); return Promise.resolve(true); }
  const current = presentation(dialog);
  cancel(dialog);
  const context = dialogs.get(dialog);
  if (context) context.open = false;
  return animate(dialog, current, { ...(context?.entry || { transform: 'translateY(12px) scale(.985)' }), opacity: 0 }, {
    phase: 'dialog-exit', duration: 240,
    complete() { if (dialog.open) dialog.close(); },
  });
}

reduced?.addEventListener('change', event => {
  if (!event.matches) return;
  // Preference changes settle immediately, including a dialog already closing.
  for (const node of [...activeNodes]) {
    const complete = active.get(node)?.complete;
    cancel(node, true); complete?.();
  }
});

export const motion = { captureLayout, animateLayout, transitionSurface, exitSurface, openDialog, closeDialog, cancel };
if (typeof window !== 'undefined') window.TormieMotion = motion;
