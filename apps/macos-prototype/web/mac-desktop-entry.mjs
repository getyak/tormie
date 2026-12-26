import {createDesktopApplication} from '/desktop-application.mjs';

export function mountMacDesktop({root,workspaceHost,agentBridge,onLocalWorkspace,onDeviceTools,onPluginsChanged,onLocalSearch,prepareLocalPane,onLocalNoteScope,onSignOut,onError,onExpandQuickNote,onFloatWriter,onImportedDraftClosed,nativeShortcuts}){
 return createDesktopApplication({root,host:{...workspaceHost.desktopHost(),agentBridge,onLocalWorkspace,onDeviceTools,onPluginsChanged,onLocalSearch,prepareLocalPane,onLocalNoteScope,onSignOut,onError,onExpandQuickNote,onFloatWriter,onImportedDraftClosed,nativeShortcuts}});
}
