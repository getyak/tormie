export type Citation = { record_id: string; version: number; coordinate: 'original_text' | 'derived_transcript'; source_hash?: string; captured_at?: string; quote?: string };
export function pendingCitationText(text: string): string;
export function normalizeCitation(value: unknown): Citation | null;
export function citationKey(value: unknown): string;
export function citationHref(value: unknown): string;
export function citationPassage(source: unknown): { quote: string; range_codepoints: [number, number] } | null;
export function citationPassageOffset(text: string, source: unknown): number;
export function citationFromHref(href: string | null | undefined, sources?: unknown[]): Citation | null;
export function citationAttributes(href: string, sources?: unknown[]): { href: string; className: string; 'data-card-citation': string; 'aria-haspopup': 'dialog' } | null;
