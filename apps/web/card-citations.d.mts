export * from './card-citation-core.mjs';
import type { Citation } from './card-citation-core.mjs';
export function createCardCitations(options: {
  root: Element | Document;
  getOwner: () => string | null;
  resolveSource?: (anchor: HTMLAnchorElement) => Citation | null;
  loadSource?: (source: Citation, options: { signal: AbortSignal }) => Promise<{ ref: Citation; text: string; text_truncated?: boolean; captured_at?: string }>;
  onOpenSource: (source: Citation, anchor: HTMLElement) => void;
}): {
  sourceTrigger: (sources: unknown[], options?: { heading?: string; label?: string }) => HTMLButtonElement | null;
  reset: () => void;
  restoreFocus: (target: HTMLElement | null) => void;
  holdFocus: (target: HTMLElement | null) => void;
  reconcile: () => void;
  dispose: () => void;
};
