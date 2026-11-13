'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');

async function motionFixture(t, options) {
  const fixture = await workspace(t, options);
  const { page } = fixture;
  // Route-backed component tests use only repository source and synthetic text.
  await page.route('**/workspace-motion.mjs', route => readFile(path.resolve(__dirname, '../../apps/web/workspace-motion.mjs'), 'utf8').then(body => route.fulfill({ contentType: 'text/javascript', body })));
  await page.evaluate(() => import('/workspace-motion.mjs'));
  return fixture;
}

test('source-anchored dialog enters finitely and close → reopen continues from its current presentation', async t => {
  const { page } = await motionFixture(t);
  const result = await page.evaluate(async () => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<button>Continue with synthetic fixture</button>';
    dialog.style.cssText = 'width:400px;height:180px';
    document.body.append(dialog);
    const trigger = document.querySelector('.profile-button');
    const source = trigger.getBoundingClientRect();
    const opening = TormieMotion.openDialog(dialog, trigger);
    let animation = dialog.getAnimations()[0];
    const frames = animation.effect.getKeyframes();
    const timing = animation.effect.getTiming();
    const origin = getComputedStyle(dialog).transformOrigin;
    animation.pause(); animation.currentTime = 90;
    const firstPresentation = getComputedStyle(dialog).transform;
    const closing = TormieMotion.closeDialog(dialog);
    animation = dialog.getAnimations()[0];
    const closeStart = new DOMMatrix(animation.effect.getKeyframes()[0].transform).toString();
    animation.pause(); animation.currentTime = 70;
    const secondPresentation = getComputedStyle(dialog).transform;
    const reopened = TormieMotion.openDialog(dialog, trigger);
    const reopenStart = new DOMMatrix(dialog.getAnimations()[0].effect.getKeyframes()[0].transform).toString();
    const outcomes = await Promise.all([opening, closing, reopened]);
    const final = { open: dialog.open, transform: getComputedStyle(dialog).transform, phase: dialog.dataset.motionPhase, children: dialog.children.length };
    await TormieMotion.closeDialog(dialog);
    return { frames, timing, origin, source: { width: source.width }, firstPresentation, closeStart, secondPresentation, reopenStart, outcomes, final, closed: !dialog.open };
  });
  assert.equal(result.timing.iterations, 1);
  assert.ok(result.timing.duration >= 200 && result.timing.duration <= 400);
  assert.match(result.timing.easing, /^linear\(/);
  assert.match(result.frames[0].transform, /translate\(-?\d/);
  assert.match(result.frames[0].transform, /scale\(0?\.985\)/);
  assert.equal(parseFloat(result.origin), 0, 'the real left-hand account trigger anchors the dialog’s left edge');
  assert.equal(result.frames.some(frame => /NaN|Infinity/.test(frame.transform)), false);
  assert.equal(result.closeStart, result.firstPresentation);
  assert.equal(result.reopenStart, result.secondPresentation);
  assert.deepEqual(result.outcomes, [false, false, true]);
  assert.deepEqual(result.final, { open: true, transform: 'none', phase: undefined, children: 1 });
  assert.equal(result.closed, true);
});

test('queued native close cannot cancel a reopened dialog and Escape uses the same finite return path', async t => {
  const { page } = await motionFixture(t);
  await page.evaluate(async () => {
    const dialog = document.createElement('dialog'); dialog.id = 'syntheticMotionDialog';
    dialog.innerHTML = '<button>Continue</button>'; document.body.append(dialog);
    await TormieMotion.openDialog(dialog, document.querySelector('.profile-button'));
    dialog.close();
    await TormieMotion.openDialog(dialog, document.querySelector('.profile-button'));
  });
  assert.equal(await page.locator('#syntheticMotionDialog').evaluate(node => node.open), true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#syntheticMotionDialog').open);
  assert.equal(await page.locator('#syntheticMotionDialog').evaluate(node => node.getAnimations().length), 0);
});

test('layout interruption starts at the visible pane position and never clones or scales reading text', async t => {
  const { page } = await motionFixture(t);
  const result = await page.evaluate(async () => {
    const pane = document.createElement('section');
    pane.textContent = 'Synthetic original stays in its mounted node.';
    pane.style.cssText = 'position:fixed;top:100px;left:100px;width:280px;height:120px;background:white';
    document.body.append(pane);
    const initialLeft = pane.getBoundingClientRect().left;
    const before = TormieMotion.captureLayout([pane]);
    pane.style.left = '210px'; pane.style.width = '350px';
    const first = TormieMotion.animateLayout(before);
    let animation = pane.getAnimations()[0]; animation.pause(); animation.currentTime = 0;
    const startLeft = pane.getBoundingClientRect().left;
    const keyframes = animation.effect.getKeyframes();
    animation.currentTime = 100;
    const interruptedLeft = pane.getBoundingClientRect().left;
    const next = TormieMotion.captureLayout([pane]);
    pane.style.left = '160px';
    const second = TormieMotion.animateLayout(next);
    animation = pane.getAnimations()[0]; animation.pause(); animation.currentTime = 0;
    const restartedLeft = pane.getBoundingClientRect().left;
    animation.finish();
    await Promise.all([first, second]);
    return { initialLeft, startLeft, interruptedLeft, restartedLeft, keyframes, finalLeft: pane.getBoundingClientRect().left, nodes: [...document.querySelectorAll('section')].filter(node => node.textContent === pane.textContent).length, phase: pane.dataset.motionPhase };
  });
  assert.ok(Math.abs(result.startLeft - result.initialLeft) < .1);
  assert.ok(Math.abs(result.restartedLeft - result.interruptedLeft) < .1);
  assert.equal(result.finalLeft, 160);
  assert.equal(result.nodes, 1);
  assert.equal(result.phase, undefined);
  assert.equal(result.keyframes.some(frame => 'width' in frame || 'height' in frame || /scale/.test(frame.transform)), false);
});

test('reduced motion applies layout and dialog closure immediately without running animations', async t => {
  const { page } = await motionFixture(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const result = await page.evaluate(async () => {
    const pane = document.querySelector('.records-pane');
    const before = TormieMotion.captureLayout([pane]);
    pane.style.marginLeft = '12px';
    await TormieMotion.animateLayout(before);
    const dialog = document.createElement('dialog'); dialog.textContent = 'Synthetic reduced-motion dialog'; document.body.append(dialog);
    await TormieMotion.openDialog(dialog, document.querySelector('.profile-button'));
    const entered = dialog.open;
    const during = dialog.getAnimations().length + pane.getAnimations().length;
    const closing = TormieMotion.closeDialog(dialog);
    const closedSynchronously = !dialog.open;
    await closing;
    const companion = document.querySelector('#liveCaptureCompanion'); companion.setState('saved', { motion: 'once' });
    return { entered, during, closedSynchronously, companionMotion: companion.getAttribute('motion'), companionState: companion.getAttribute('state') };
  });
  assert.deepEqual(result, { entered: true, during: 0, closedSynchronously: true, companionMotion: 'none', companionState: 'saved' });
});

test('enabling reduced motion during dialog dismissal settles it immediately', async t => {
  const { page } = await motionFixture(t);
  await page.evaluate(async () => {
    const dialog = document.createElement('dialog'); dialog.id = 'syntheticReducedDialog';
    dialog.textContent = 'Synthetic active transition'; document.body.append(dialog);
    await TormieMotion.openDialog(dialog);
    window.syntheticClosing = TormieMotion.closeDialog(dialog);
    const animation = dialog.getAnimations()[0]; animation.pause(); animation.currentTime = 80;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.querySelector('#syntheticReducedDialog').open);
  assert.equal(await page.locator('#syntheticReducedDialog').evaluate(node => node.getAnimations().length), 0);
  assert.equal(await page.evaluate(() => window.syntheticClosing), true, 'settling the close still completes its caller’s intended action');
});

test('surface exit is finite, can be reversed and leaves data and visibility to its caller', async t => {
  const { page } = await motionFixture(t);
  const result = await page.evaluate(async () => {
    const pane = document.createElement('section'); pane.textContent = 'Synthetic interpretation stays mounted.';
    pane.style.cssText = 'position:fixed;left:100px;top:100px;width:300px;height:140px'; document.body.append(pane);
    const exiting = TormieMotion.exitSurface(pane, { direction: 1 });
    const animation = pane.getAnimations()[0], timing = animation.effect.getTiming();
    animation.pause(); animation.currentTime = 80;
    const current = getComputedStyle(pane).transform;
    const entering = TormieMotion.transitionSurface(null, pane, { direction: -1 });
    const restarted = new DOMMatrix(pane.getAnimations()[0].effect.getKeyframes()[0].transform).toString();
    const results = await Promise.all([exiting, entering]);
    return { timing, current, restarted, results, mounted: pane.isConnected, hidden: pane.hidden, text: pane.textContent };
  });
  assert.ok(result.timing.duration >= 200 && result.timing.duration <= 400);
  assert.equal(result.current, result.restarted);
  assert.deepEqual(result.results, [false, true]);
  assert.equal(result.mounted, true);
  assert.equal(result.hidden, false);
  assert.equal(result.text, 'Synthetic interpretation stays mounted.');
});

test('app companion feedback is finite and its reserved slot keeps short-window save scope reachable', async t => {
  const { page } = await motionFixture(t, { viewport: { width: 320, height: 280 } });
  await page.addStyleTag({ content: await readFile(path.resolve(__dirname, '../../design/workspace-motion.css'), 'utf8') });
  await page.locator('#captureInput').fill('Synthetic compact motion acceptance.');
  const result = await page.evaluate(async () => {
    const companion = document.querySelector('#liveCaptureCompanion');
    const controls = ['#voiceButton', '#saveCapture', '.ask-option'].map(selector => document.querySelector(selector));
    const geometry = () => controls.map(node => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
    companion.setState('idle');
    const idle = geometry(), idleHidden = companion.checkVisibility()?'visible':'hidden';
    companion.setState('listening', { motion: 'once' });
    await new Promise(requestAnimationFrame);
    const active = geometry(), listening = companion.checkVisibility()?'visible':'hidden';
    const iterations = companion.querySelector('img').getAnimations().map(animation => animation.effect.getTiming().iterations);
    companion.setState('idle', { motion: 'loop' });
    await new Promise(requestAnimationFrame);
    const appLoop = companion.querySelector('img').getAnimations().some(animation => animation.effect.getTiming().iterations === Infinity);
    return { idle, active, idleHidden, listening, iterations, appLoop, height: innerHeight, width: innerWidth };
  });
  assert.equal(result.idleHidden, 'hidden');
  assert.equal(result.listening, 'hidden','the shared writing toolbar keeps its decorative companion hidden');
  assert.deepEqual(result.active, result.idle);
  assert.equal(result.appLoop, false);
  assert.ok(result.iterations.every(value => value === 1));
  for (const box of result.active) {
    assert.ok(box.top >= 0 && box.bottom <= result.height, JSON.stringify(box));
    assert.ok(box.left >= 0 && box.right <= result.width, JSON.stringify(box));
  }
});

test('device storage rejection leaves words editable and never shows a saved companion pose', async t => {
  const { page, calls } = await motionFixture(t);
  await page.evaluate(async () => {
    const { Outbox, OutboxError } = await import('/outbox.mjs');
    Outbox.prototype.enqueue = async () => { throw new OutboxError('outbox_quota', 'Synthetic device storage did not confirm this save.'); };
    window.syntheticMotionPoses = [];
    const node = document.querySelector('#liveCaptureCompanion');
    new MutationObserver(() => window.syntheticMotionPoses.push(node.getAttribute('state'))).observe(node, { attributes: true, attributeFilter: ['state'] });
  });
  await page.locator('#captureInput').fill('Synthetic words preserved after failed storage.');
  await page.locator('#saveCapture').click();
  await page.waitForFunction(() => document.querySelector('#captureStatus').textContent.includes('did not confirm'));
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic words preserved after failed storage.');
  assert.equal(await page.evaluate(() => window.syntheticMotionPoses.includes('saved')), false);
  assert.equal(calls.some(call => call.method === 'POST'), false);
});
