'use strict';

async function online(route) {
  try { return await route.request().frame().evaluate(() => navigator.onLine); }
  catch { return true; }
}

async function withoutDesktopSessionContract(routes) {
  await routes.route('**/api/v1/auth/{session,email/login,email/register}',async route=>{
    // route.fetch() uses Playwright's own network connection. Leave the
    // request in the browser when exercising an actual offline reload.
    if (!await online(route)) return route.continue();
    const response=await route.fetch(),result=await response.json();
    delete result.workspace;
    await route.fulfill({response,json:result});
  });
}

// Exercise the retained compatibility workspace against the real service. New
// shared entrypoints have their own actual-host/client-parity acceptance cases.
async function useLegacyWorkspace(context) {
  await withoutDesktopSessionContract(context);
  await context.route('**/api/v1/config',async route=>{
    if (!await online(route)) return route.continue();
    const response=await route.fetch(),configuration=await response.json();
    configuration.capabilities.shared_workspace=false;delete configuration.capabilities.desktop_application;
    delete configuration.capabilities.unified_capabilities;
    delete configuration.capabilities.conversation_contexts;delete configuration.capabilities.conversation_context_management;
    await route.fulfill({response,json:configuration});
  });
  return context;
}
async function legacyContext(browser,options={}) {return useLegacyWorkspace(await browser.newContext(options));}
module.exports={withoutDesktopSessionContract,useLegacyWorkspace,legacyContext};
