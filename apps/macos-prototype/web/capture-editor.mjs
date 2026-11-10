const { createCaptureEditor } = await import(typeof window === 'undefined' ? '../../web/writing-editor.mjs' : '/writing-editor.mjs');
export { createCaptureEditor };
