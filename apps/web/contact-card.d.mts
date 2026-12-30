export type ContactRequest=(path:string,options:Record<string,unknown>)=>Promise<unknown>;
export function renderContact(card:unknown,request:ContactRequest):HTMLElement;
