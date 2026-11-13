// Account-owned credentials stay with the account broker. Only local MCP IDs
// map to this Mac's directory-hashed Keychain namespace.
export async function clearWorkspaceConnectionSecrets(store,clear){
 for(const connection of store.data.capabilityLibrary?.connections||[])
  if(connection.kind==='mcp'&&!connection.accountOwned)await clear(connection.id);
}
