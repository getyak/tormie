'use strict';
// Identity and presentation only: this component never captures, saves or sends.
(() => {
  const states = new Set(['idle', 'wave', 'listening', 'thinking', 'saved', 'rest', 'photo']);
  class TormieCompanion extends HTMLElement {
    static observedAttributes = ['state', 'motion', 'label'];
    connectedCallback() {
      if (!this.image) {
        this.image = document.createElement('img');
        this.image.alt = '';
        if (this.getAttribute('loading') === 'lazy') this.image.loading = 'lazy';
        this.image.decoding = 'async';
        this.image.draggable = false;
        this.image.width = this.image.height = 256;
        this.image.addEventListener('error', () => {
          const idle = '/design/assets/tormie/idle.png';
          const icon = '/design/assets/tormie/app-icon.png';
          if (this.image.getAttribute('src') !== idle && this.image.getAttribute('src') !== icon) this.image.src = idle;
          else if (this.image.getAttribute('src') === idle) this.image.src = icon;
        });
        this.image.addEventListener('animationend', () => {
          if (this.getAttribute('motion') === 'once') this.setAttribute('motion', 'none');
        });
        this.append(this.image);
      }
      this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
      this.onMotionPreference = () => {
        if (this.reduced.matches) {
          cancelAnimationFrame(this.motionFrame);
          this.setAttribute('motion', 'none');
        }
      };
      this.reduced.addEventListener('change', this.onMotionPreference);
      this.onMotionPreference();
      this.render();
    }
    attributeChangedCallback() { if (this.image) this.render(); }
    disconnectedCallback() {
      cancelAnimationFrame(this.motionFrame);
      this.reduced?.removeEventListener('change', this.onMotionPreference);
    }
    render() {
      const state = states.has(this.getAttribute('state')) ? this.getAttribute('state') : 'idle';
      this.dataset.pose = state;
      const src = `/design/assets/tormie/${state}.png`;
      const asset = typeof TORMIE_POSES === 'undefined' ? src : TORMIE_POSES[state] || src;
      if (this.image.getAttribute('src') !== asset) this.image.src = asset;
      const label = this.getAttribute('label');
      if (label) {
        this.setAttribute('role', 'img');
        this.setAttribute('aria-label', label);
        this.removeAttribute('aria-hidden');
      } else {
        this.removeAttribute('role');
        this.removeAttribute('aria-label');
        this.setAttribute('aria-hidden', 'true');
      }
    }
    setState(state, { motion = 'none' } = {}) {
      cancelAnimationFrame(this.motionFrame);
      this.setAttribute('state', states.has(state) ? state : 'idle');
      this.setAttribute('motion', 'none');
      if (motion !== 'none' && !this.reduced?.matches) this.motionFrame = requestAnimationFrame(() => {
        // Only the explicitly controlled, pausable character study may loop.
        if (this.isConnected) this.setAttribute('motion', motion === 'loop' && this.id === 'mainCompanion' ? 'loop' : 'once');
      });
    }
    play() {
      // Restart only on an explicit action; normal idle never loops.
      this.setState(this.getAttribute('state'), { motion: 'once' });
    }
  }
  if (!customElements.get('tormie-companion')) customElements.define('tormie-companion', TormieCompanion);
})();
