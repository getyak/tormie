// Compatibility entry; desktop clients share one implementation.
const { createDiscussionLayout } = await import(typeof window === 'undefined' ? '../../web/desktop-discussion.mjs' : '/desktop-discussion.mjs');
export { createDiscussionLayout };
