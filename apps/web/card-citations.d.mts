export type Citation = { record_id: string; version: number; coordinate: 'original_text' | 'derived_transcript'; source_hash?: string; captured_at?: string; quote?: string };
export function normalizeCitation(value: unknown): Citation | null;
export function citationKey(value: unknown): string;
export function citationHref(value: unknown): string;
export function citationFromHref(href: string | null | undefined, sources?: unknown[]): Citation | null;
export function citationAttributes(href: string, sources?: unknown[]): { href: string; className: string; 'data-card-citation': string; 'aria-haspopup': 'dialog' } | null;
export function createCardCitations(options: {
  root: Element | Document;
  getOwner: () => string | null;
  resolveSource?: (anchor: HTMLAnchorElement) => Citation | null;
  loadSource?: (source: Citation, options: { signal: AbortSignal }) => Promise<{ ref: Citation; text: string; text_truncated?: boolean; captured_at?: string }>;
  onOpenSource: (source: Citation, anchor: HTMLElement, options?: { exact?: boolean }) => void;
}): {
  sourceTrigger: (sources: unknown[], options?: { heading?: string; label?: string }) => HTMLButtonElement | null;
  reset: () => void;
  restoreFocus: (target: HTMLElement | null) => void;
  holdFocus: (target: HTMLElement | null) => void;
  reconcile: () => void;
  dispose: () => void;
};
