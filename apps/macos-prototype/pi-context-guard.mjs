/** A failed authorization must also erase the provider-bound transcript because
 * Pi reports extension exceptions and would otherwise continue with old text. */
export async function guardProviderContext({authorize,abort,messages}) {
 try {await authorize();return {messages};}
 catch {abort();return {messages:[]};}
}
