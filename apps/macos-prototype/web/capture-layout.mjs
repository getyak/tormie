// Compatibility entry; desktop clients share one implementation.
const { createCaptureLayout } = await import(typeof window === 'undefined' ? '../../web/desktop-capture.mjs' : '/desktop-capture.mjs');
export { createCaptureLayout };
