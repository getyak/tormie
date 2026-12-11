import {createDesktopApplication} from '/desktop-application.mjs';

export function mountMacDesktop({root,workspaceHost,onLocalWorkspace,onDeviceTools,onPluginsChanged,onLocalSearch,prepareLocalPane,onLocalNoteScope,onSignOut,onError,onExpandQuickNote,onImportedDraftClosed,nativeShortcuts}){
 return createDesktopApplication({root,host:{...workspaceHost.desktopHost(),onLocalWorkspace,onDeviceTools,onPluginsChanged,onLocalSearch,prepareLocalPane,onLocalNoteScope,onSignOut,onError,onExpandQuickNote,onImportedDraftClosed,nativeShortcuts}});
}
