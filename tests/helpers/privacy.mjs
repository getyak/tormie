// Synthetic fixtures must explicitly opt in. Production has no enforcement bypass.
export function grantSyntheticProcessing(app,user){
 return app.store.privacy.update(typeof user==='string'?user:user.id,{ai_processing:true,voice_transcription:true,disclosure_version:app.store.privacy.disclosure().version});
}
