// Compatibility entry; desktop clients share one implementation.
const { createSidebarLayout } = await import(typeof window === 'undefined' ? '../../web/desktop-sidebar.mjs' : '/desktop-sidebar.mjs');
export { createSidebarLayout };
