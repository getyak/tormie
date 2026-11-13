// Compatibility entry; desktop clients share one implementation.
const { icon } = await import(typeof window === 'undefined' ? '../../web/desktop-icons.mjs' : '/desktop-icons.mjs');
export { icon };
