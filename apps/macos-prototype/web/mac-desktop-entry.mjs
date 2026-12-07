import {createDesktopApplication} from '/desktop-application.mjs';

export function mountMacDesktop({root,workspaceHost,onLocalWorkspace,onLocalNoteScope,onSignOut,onError,onExpandQuickNote}){
 return createDesktopApplication({root,host:{...workspaceHost.desktopHost(),onLocalWorkspace,onLocalNoteScope,onSignOut,onError,onExpandQuickNote}});
}
