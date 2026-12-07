import {createDesktopApplication} from '/desktop-application.mjs';

export function mountMacDesktop({root,workspaceHost,onLocalWorkspace,onSignOut,onError,onExpandQuickNote,onImportedDraftClosed}){
 return createDesktopApplication({root,host:{...workspaceHost.desktopHost(),onLocalWorkspace,onSignOut,onError,onExpandQuickNote,onImportedDraftClosed}});
}
