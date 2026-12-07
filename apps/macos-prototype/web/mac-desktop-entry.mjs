import {createDesktopApplication} from '/desktop-application.mjs';

export function mountMacDesktop({root,workspaceHost,onLocalWorkspace,onLocalSearch,prepareLocalPane,onLocalNoteScope,onSignOut,onError,onExpandQuickNote,onImportedDraftClosed,nativeShortcuts}){
 return createDesktopApplication({root,host:{...workspaceHost.desktopHost(),onLocalWorkspace,onLocalSearch,prepareLocalPane,onLocalNoteScope,onSignOut,onError,onExpandQuickNote,onImportedDraftClosed,nativeShortcuts}});
}
