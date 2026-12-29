// Raster pages preserve the exact proof and omit source metadata, URLs and hidden layers.
export async function proofPDF(count, paint, current) {
  const chunks = [], offsets = [0];
  let size = 0;
  const add = value => { const blob = new Blob([value]); chunks.push(blob); size += blob.size; };
  const object = (id, value) => { offsets[id]=size; add(id+' 0 obj\n'+value+'\nendobj\n'); };
  add('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+count+' /Kids ['+Array.from({length:count},(_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
  for (let i=0;i<count;i++) {
    if (!current()) throw new DOMException('Cancelled','AbortError');
    const canvas = paint(i), w = canvas.width, h = canvas.height, id=3+i*3;
    const jpeg = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.96));
    if (!jpeg || jpeg.type!=='image/jpeg' || size+jpeg.size>64*1024*1024) throw new Error('PDF');
    const draw='q '+w/2+' 0 0 '+h/2+' 0 0 cm /Im Do Q\n';
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w/2+' '+h/2+'] /Resources << /XObject << /Im '+(id+2)+' 0 R >> >> /Contents '+(id+1)+' 0 R >>');
    object(id+1,'<< /Length '+draw.length+' >>\nstream\n'+draw+'endstream');
    offsets[id+2]=size;
    add((id+2)+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+w+' /Height '+h+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.size+' >>\nstream\n');
    add(jpeg); add('\nendstream\nendobj\n');
  }
  const xref = size;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) add(String(offset).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Root 1 0 R /Size '+offsets.length+' >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}

export async function readRecording(url,ownerID,signal) {
  const response = await fetch(url,{headers:ownerID ? {'X-Tormie-User-ID':ownerID} : {},signal,cache:'no-store',redirect:'error'});
  const limit=32*1024*1024;
  if (!response.ok || Number(response.headers.get('content-length'))>limit) throw new Error('Audio');
  const bytes=await response.arrayBuffer();
  if (bytes.byteLength>limit || signal.aborted) throw new Error('Audio');
  return new OfflineAudioContext(1,1,24000).decodeAudioData(bytes);
}

// No speaker, microphone, remote encoder or automatic playback. The outgoing
// track connects only to a private stream and stops at the selected end.
export async function voiceMovie(proof,buffer,start,end,signal) {
  const mimeType=['video/mp4','video/webm;codecs=vp8,opus','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));
  const context = new AudioContext();
  const stage=document.createElement('canvas');
  stage.width=720; stage.height=900;
  const ctx=stage.getContext('2d'), track=context.createMediaStreamDestination();
  let stream, interval;
  try {
    await context.resume();
    if (signal.aborted) throw new DOMException('Cancelled','AbortError');
    const source=context.createBufferSource();
    source.buffer=buffer;
    source.connect(track);
    stream=stage.captureStream(15);
    stream.addTrack(track.stream.getAudioTracks()[0]);
    const recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
    const chunks=[];
    const begin=context.currentTime;
    const paint=()=>{
      const ratio=Math.min(720/proof.width,900/proof.height);
      ctx.fillStyle='#191d19';ctx.fillRect(0,0,720,900);
      ctx.drawImage(proof,(720-proof.width*ratio)/2,(900-proof.height*ratio)/2,proof.width*ratio,proof.height*ratio);
      ctx.fillStyle='#83a58a';ctx.fillRect(0,892,720*Math.min(1,(context.currentTime-begin)/(end-start)),8);
    };
    return await new Promise((resolve,reject)=>{
      const stop=()=>{ if (recorder.state!=='inactive') recorder.stop(); };
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onerror=()=>reject(new Error('Recording'));
      recorder.onstop=()=>{
        signal.removeEventListener('abort',stop);
        if (!chunks.length || signal.aborted) reject(new Error('Recording'));
        else resolve(new Blob(chunks,{type:recorder.mimeType.split(';')[0]}));
      };
      signal.addEventListener('abort',stop,{once:true});
      source.onended=stop;
      recorder.start();paint();interval=setInterval(paint,66);
      source.start(0,start,end-start);
    });
  } finally {
    clearInterval(interval);stream?.getTracks().forEach(track=>track.stop());await context.close();
  }
}
