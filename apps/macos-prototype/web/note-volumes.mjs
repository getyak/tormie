// Each volume fits the same input budget used by the local import route.
export function noteVolumes({format,notes},limit=18*1024*1024){
  const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const overhead=bytes({format,notes:[]});
  let size=overhead;
  const parts=[{format,notes:[]}];
  for(const note of notes){
    const length=bytes(note)+1;
    if(length+overhead>limit)throw Error('This note needs a full workspace backup.');
    if(size+length>limit){parts.push({format,notes:[]});size=overhead;}
    parts.at(-1).notes.push(note);size+=length;
  }
  return parts;
}
