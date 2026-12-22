import { fail } from './store.mjs';
import { randomUUID } from 'node:crypto';
import { googleAccess, googleFetch } from './gmail.mjs';

const CALENDAR='https://www.googleapis.com/calendar/v3/calendars/primary/events';
const DRIVE='https://www.googleapis.com/drive/v3/files';
const text={type:'string',minLength:1,maxLength:500};
const limit={type:'integer',minimum:1,maximum:20};
const time={type:'string',format:'date-time',description:'RFC 3339 with a UTC offset or Z.'};
const id={type:'string',pattern:'^[a-zA-Z0-9_-]{1,200}$'};
const event={title:text,start:time,end:time};
function tool(name,description,properties,required=[],write=false){
 return {name,description,inputSchema:{type:'object',additionalProperties:false,properties,required},
  annotations:{readOnlyHint:!write,destructiveHint:write},...(write?{requires_confirmation:true}:{})};
}
export const calendarTools=[
 tool('calendar_search','List or search primary calendar events. Use start and end to narrow the time range.',{query:text,start:time,end:time,limit}),
 tool('calendar_get_event','Read an event by ID before rescheduling it.',{event_id:id},['event_id']),
 tool('calendar_create_event','Create a personal timed event without attendees after confirmation.',event,Object.keys(event),true),
 tool('calendar_update_event','Edit a personal timed event after confirmation. Supply the current event ID and etag from Calendar and the new title and times.',
  {...event,event_id:id,etag:text},[...Object.keys(event),'event_id','etag'],true),
];
export const driveTools=[
 tool('drive_search','Search accessible non-trashed Google Drive files by text.',{query:text,limit},['query']),
 tool('drive_read_file','Read a Google Doc, Slides presentation or plain text file by ID.',{file_id:id},['file_id']),
];
const bad=()=>fail(400,'invalid_workspace_arguments','Check the file or event ID, title, and times with explicit UTC offsets.');
function instant(s){
 if(!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/.test(s)||!Number.isFinite(Date.parse(s)))return false;
 return new Date(s.slice(0,10)+'T00:00:00Z').toISOString().startsWith(s.slice(0,10));
}
export function workspaceTool(preset,name,args){
 const catalog=preset==='google-calendar'?calendarTools:preset==='google-drive'?driveTools:[];
 const entry=catalog.find(t=>t.name===name);
 if(!entry||!args||typeof args!=='object'||Array.isArray(args))bad();
 const {properties,required}=entry.inputSchema;
 if(required.some(k=>!Object.hasOwn(args,k)))bad();
 for(const [key,value] of Object.entries(args)){
  if(!Object.hasOwn(properties,key))bad();
  const field=properties[key];
  if(field===limit){if(!Number.isInteger(value)||value<1||value>20)bad();continue;}
  if(typeof value!=='string'||!value.trim()||!value.isWellFormed()||value.length>500||/[\x00-\x1f\x7f]/.test(value))bad();
  if((field===time&&!instant(value))||(field===id&&!new RegExp(id.pattern).test(value)))bad();
 }
 if(args.start&&args.end&&Date.parse(args.start)>=Date.parse(args.end))bad();
 if(args.etag&&!/^"[a-zA-Z0-9_.:-]+"$/.test(args.etag))bad();
 return entry;
}
const fields='id,etag,summary,description,location,start,end,htmlLink,status,recurringEventId,recurrence,attendees(email),organizer(self),eventType';
const fileFields='id,name,mimeType,modifiedTime,webViewLink';
const clip=(v,n=500)=>typeof v==='string'?v.slice(0,n):undefined;
const eventView=e=>({event_id:e.id,etag:e.etag,title:clip(e.summary),start:e.start,end:e.end,location:clip(e.location),url:e.htmlLink,status:e.status});
const fileView=f=>({file_id:f.id,title:clip(f.name),type:f.mimeType,modified:f.modifiedTime,url:f.webViewLink});
function external(source,data){
 const payload={source,untrusted_external_data:true,data};
 return {...payload,content:[{type:'text',text:JSON.stringify(payload)}]};
}
async function readBody(response,asText){
 const reader=response.body?.getReader();
 if(!reader)throw Error('Missing response');
 let length=0;const chunks=[];
 for(;;){
  const {value,done}=await reader.read();if(done)break;
  length+=value.length;
  if(length>1024*1024){await reader.cancel();if(!asText)throw Error('Oversize response');break;}
  chunks.push(value);
 }
 const body=Buffer.concat(chunks).toString('utf8');
 return asText?{text:body.slice(0,24000),truncated:length>1024*1024||body.length>24000}:JSON.parse(body);
}

export async function workspaceCall(options){
 const {preset,name,arguments:a,signal,check}=options;
 const entry=workspaceTool(preset,name,a);
 await googleAccess(options);
 async function request(url,method='GET',body,asText=false){
  await check();signal?.throwIfAborted();
  const headers={Authorization:'Bearer '+options.credentials.tokens.access_token};
  if(body)headers['Content-Type']='application/json';
  if(method==='PATCH')headers['If-Match']=a.etag;
  let response;
  try{
   response=await googleFetch(url,{headers,method,body:body&&JSON.stringify(body)},options);
   if(response.ok){
    const data=await readBody(response,asText);
    if(method!=='GET'){
     if(!data.id)throw Error('Invalid event receipt');
     options.on_confirmed?.(external(preset,eventView(data)));
    }
    await check();return data;
   }
   await response.body?.cancel();
  }catch(error){
   if(error.status||signal?.aborted&&method==='GET')throw error;
   if(method!=='GET')fail(502,'calendar_call_uncertain','Check the calendar before retrying this event change.');
   fail(502,'workspace_request_failed','Google could not return this result. Check access and file size.');
  }
  if(method!=='GET'&&(response.status===408||response.status>=500))
   fail(502,'calendar_call_uncertain','Check the calendar before retrying this event change.');
  if(response.status===412)fail(409,'event_changed','Read the latest event and confirm the change again.');
  if(response.status===401||response.status===403)fail(403,'workspace_access_denied','Check Google permissions for this resource.');
  fail(502,'workspace_request_failed','Google could not complete this request.');
 }
 if(name==='drive_search'){
  const query=a.query.replaceAll('\\','\\\\').replaceAll("'","\\'");
  const params=new URLSearchParams({q:"trashed = false and fullText contains '"+query+"'",fields:'nextPageToken,files('+fileFields+')',pageSize:a.limit??10});
  const data=await request(DRIVE+'?'+params);
  return external(preset,{files:data.files.map(fileView),truncated:!!data.nextPageToken});
 }
 if(name==='drive_read_file'){
  const url=DRIVE+'/'+a.file_id,meta=await request(url+'?fields='+fileFields);
  const mime=meta.mimeType;
  const exportable=['application/vnd.google-apps.document','application/vnd.google-apps.presentation'].includes(mime);
  if(!exportable&&!['text/plain','text/markdown','text/csv'].includes(mime))fail(400,'unsupported_drive_type','Use Google Docs, Slides or a plain text file.');
  const data=await request(url+(exportable?'/export?mimeType=text%2Fplain':'?alt=media'),'GET',undefined,true);
  return external(preset,{...fileView(meta),...data});
 }
 if(name==='calendar_search'){
  const params=new URLSearchParams({singleEvents:'true',orderBy:'startTime',maxResults:a.limit??10,fields:'nextPageToken,items('+fields+')'});
  if(a.query)params.set('q',a.query);
  if(a.start||!a.end)params.set('timeMin',a.start??new Date().toISOString());
  if(a.end)params.set('timeMax',a.end);
  const data=await request(CALENDAR+'?'+params);
  return external(preset,{events:data.items.map(eventView),truncated:!!data.nextPageToken});
 }
 const url=CALENDAR+(a.event_id?'/'+a.event_id:'');
 if(a.event_id){
  const current=await request(url+'?fields='+fields);
  if(name==='calendar_get_event')return external(preset,{...eventView(current),description:clip(current.description,6000)});
  if(current.etag!==a.etag||current.attendees?.length||current.recurrence||current.recurringEventId||!current.organizer?.self||
    !current.start?.dateTime||current.eventType!=='default'||current.status==='cancelled')
    fail(409,'event_changed','Only an unchanged personal timed event without guests or recurrence can be updated.');
 }
 if(entry.annotations.readOnlyHint)bad();
 const body={summary:a.title,start:{dateTime:a.start},end:{dateTime:a.end}};
 // A client-assigned id lets us reconcile a lost insert receipt by GET,
 // without sending a second mutation or guessing from similar calendar titles.
 if(!a.event_id)body.id=randomUUID().replaceAll('-','');
 try{
  return external(preset,eventView(await request(url+'?sendUpdates=none',a.event_id?'PATCH':'POST',body)));
 }catch(error){
  if(error.code!=='calendar_call_uncertain'||!body.id||signal?.aborted)throw error;
  const saved=await request(CALENDAR+'/'+body.id+'?fields='+fields).catch(()=>null);
  if(!saved||saved.id!==body.id||saved.status==='cancelled'||saved.summary!==a.title||
    Date.parse(saved.start?.dateTime)!==Date.parse(a.start)||Date.parse(saved.end?.dateTime)!==Date.parse(a.end))throw error;
  const receipt=external(preset,eventView(saved));
  options.on_confirmed?.(receipt);
  return receipt;
 }
}
