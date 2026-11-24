import {createDesktopApplication} from '/desktop-application.mjs';

export function mountMacDesktop({root,workspaceHost,noteSearch,onLocalWorkspace,onSignOut,onError}){
 return createDesktopApplication({root,host:{...workspaceHost.desktopHost(),noteSearch,onLocalWorkspace,onSignOut,onError}});
}
