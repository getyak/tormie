/** Historical iOS transcripts remain derived; explicit layer metadata wins. */
export function derivedRecordBody(record){return record?.meta?.text_layer!==undefined?record.meta.text_layer==='derived_transcript':record?.kind==='audio'&&record.meta?.source==='ios'&&record.meta?.transcript?.derived===true;}
