const { markdown, noteMarkdown } = await import(typeof window === 'undefined' ? '../../web/workspace-markdown.mjs' : '/workspace-markdown.mjs');
export { markdown, noteMarkdown };
