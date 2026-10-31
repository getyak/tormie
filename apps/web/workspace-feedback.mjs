// A local recovery surface, not a new persistence or retry policy.
import { motion } from './workspace-motion.mjs';

export function paintIssue(container, { title, detail, action, actionId, retry } = {}) {
  if (!container) return;
  container.hidden = false;
  container.classList.add('recovery-feedback');
  const icon = document.createElement('span');
  icon.className = 'recovery-feedback-icon'; icon.textContent = '!'; icon.setAttribute('aria-hidden', 'true');
  const copy = document.createElement('div'); copy.className = 'recovery-feedback-copy';
  const heading = document.createElement('strong'); heading.textContent = title;
  const explanation = document.createElement('span'); explanation.textContent = detail;
  copy.append(heading, explanation);
  container.replaceChildren(icon, copy);
  if (action && retry) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'quiet-button';
    if (actionId) button.id = actionId;
    button.textContent = action;
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      try { await retry(); }
      finally { if (button.isConnected) button.disabled = false; }
    };
    container.append(button);
  }
  motion.transitionSurface(null, container, { direction: -1 });
}

export function clearIssue(container) {
  if (!container) return;
  motion.cancel(container);
  container.classList.remove('recovery-feedback');
  container.replaceChildren();
}
