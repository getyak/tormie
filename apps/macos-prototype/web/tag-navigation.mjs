// Compatibility entry; desktop clients share one implementation.
const { createTagNavigation } = await import(typeof window === 'undefined' ? '../../web/desktop-tags.mjs' : '/desktop-tags.mjs');
export { createTagNavigation };
