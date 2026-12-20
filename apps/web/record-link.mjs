// Saved-note link identity shared by the desktop clients and CLI/MCP tools.
// Keep DOM and menu code out of this module: packages import it directly.
export function recordLink(record) {
 if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(record?.id||'')||!Number.isSafeInteger(record.version)||record.version<1)throw new Error('Choose a saved note version.');
 return 'tormie://record/'+record.id+'?version='+record.version;
}
