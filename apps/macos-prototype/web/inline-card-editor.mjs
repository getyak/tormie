// Compatibility entry; desktop clients share one implementation.
const { createInlineCardEditor } = await import(typeof window === 'undefined' ? '../../web/desktop-inline-editor.mjs' : '/desktop-inline-editor.mjs');
export { createInlineCardEditor };
