/** Chat-only shortcuts. Capture editors keep their separate save behavior.
 * Forward composition events even when a mention picker owns the keydown.
 * Call keyDown after mention handling; true means the Enter was consumed.
 */
export function createChatKeyboard({ onSend, canSend = () => true, isComposing = () => false, ownsEnter = () => false } = {}) {
  let composing = false, compositionEndedAt = -Infinity;
  const timeOf = event => Number.isFinite(event?.timeStamp) ? event.timeStamp : performance.now();
  return {
    get composing() { return composing; },
    compositionStart() { composing = true; },
    compositionEnd(event) { composing = false; compositionEndedAt = timeOf(event); },
    reset() { composing = false; compositionEndedAt = -Infinity; },
    keyDown(event) {
      if (event.key !== 'Enter' || event.defaultPrevented || event.shiftKey || event.altKey || ownsEnter(event)) return false;
      // Safari can dispatch the confirmation Enter just after compositionend,
      // with isComposing=false and keyCode=13. It still belongs to the IME.
      const sinceComposition = timeOf(event) - compositionEndedAt;
      if (composing || isComposing() || event.isComposing || event.keyCode === 229 || (sinceComposition >= 0 && sinceComposition < 50)) return false;
      event.preventDefault(); event.stopPropagation?.();
      const input = event.target;
      if (!event.repeat && !input?.disabled && !input?.readOnly && !input?.matches?.(':disabled') && canSend()) onSend();
      return true;
    }
  };
}
