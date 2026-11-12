// Compatibility entry; one desktop card menu serves Web and macOS.
const {createCardMenu,recordLink,countWords}=await import(typeof window==='undefined'?'../../web/desktop-card-menu.mjs':'/desktop-card-menu.mjs');
export {createCardMenu,recordLink,countWords};
