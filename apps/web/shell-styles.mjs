export const workspaceStyles = ['desktop-workspace.css','capture-workspace.css','writing-editor.css','capture-media.css','card-citations.css'];
export const desktopStyles=['desktop-mentions.css','desktop-application-base.css','desktop-surface.css','desktop-application.css','desktop-card-menu.css','record-trash.css','desktop-library.css','desktop-places.css','note-map.css','desktop-calendar.css','writing-references.css'];

// Only the packaged Web build defines this table. Native and development hosts
// use the same fixed public paths that their existing file servers expose.
export function publicAsset(path) {
  return typeof TORMIE_WEB_ASSETS === 'undefined' ? path : TORMIE_WEB_ASSETS[path] || path;
}
