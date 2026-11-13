import Foundation

@main struct WatchPrivacyTests {
  private struct LegacyApprovals: Codable { var active: WatchBinding?; var known: [WatchBinding] }
  static var checks = 0, failures = 0
  static func check(_ value: Bool, _ label: String) { checks += 1; if !value { failures += 1; print("FAIL: " + label) } }
  static func refuses(_ label: String, _ action: () throws -> Void) { do { try action();check(false,label) } catch { check(true,label) } }
  static func main() throws {
    let root=FileManager.default.temporaryDirectory.appendingPathComponent("watch-privacy-"+UUID().uuidString)
    defer { try? FileManager.default.removeItem(at:root) }
    let owner=try SystemCaptureAccount(origin:"https://synthetic.example.invalid",userID:UUID())
    let context=SystemCaptureContext(account:owner,generation:UUID(),expiresAt:.distantFuture)
    let phone=WatchPhoneStore(root:root.appendingPathComponent("fresh"))
    let automatic=try phone.connect(context:context,paired:true,installed:true)!
    check(!automatic.liveTextAllowed,"unknown account permission defaults off")
    _=try phone.approve(context:context,liveTextAllowed:false)
    let reconnect=try phone.connect(context:context,paired:true,installed:true)!
    check(!reconnect.liveTextAllowed,"reconnect does not grant live text")
    let candidate=WatchBinding(id:UUID(),account:owner,generation:context.generation,liveTextAllowed:true)
    var legacyJSON=try JSONSerialization.jsonObject(with:JSONEncoder().encode(candidate)) as! [String:Any]
    legacyJSON.removeValue(forKey:"liveTextPolicyVersion")
    let legacy=try JSONDecoder().decode(WatchBinding.self,from:JSONSerialization.data(withJSONObject:legacyJSON))
    check(!legacy.isLiveTextAuthorized,"historical persisted true is not current authorization")
    let oldWatch=WatchJournal(root:root.appendingPathComponent("old-watch"))
    try oldWatch.activate(legacy)
    let raw=try oldWatch.begin(liveText:true)
    check(!raw.liveText,"offline restored legacy binding records originals without PCM intent")
    let legacyPhone=WatchPhoneStore(root:root.appendingPathComponent("legacy"))
    try FileManager.default.createDirectory(at:legacyPhone.root,withIntermediateDirectories:true)
    try JSONEncoder().encode(LegacyApprovals(active:legacy,known:[legacy])).write(to:legacyPhone.root.appendingPathComponent("approvals.json"))
    let freshGrant=try legacyPhone.approve(context:context,liveTextAllowed:true)
    check(freshGrant.id != legacy.id,"historical hardcoded true cannot become a verified grant")
    let recording=WatchCaptureManifest(id:UUID(),binding:freshGrant,createdAt:Date(),timezone:"UTC",liveText:true)
    let newGrant=WatchBinding(id:UUID(),account:owner,generation:context.generation,liveTextAllowed:true)
    check(!newGrant.allowsLiveText(for:recording),"active-capture UI does not show live text after a permission-period change")
    check(newGrant.allowsLiveText(for:nil),"idle live-text mode is available only with a current grant")
    refuses("new consent ID refuses historical PCM start") { _=try WatchRelayGate(capture:recording,attempt:UUID(),current:newGrant) }
    let attempt=UUID();var relay=try WatchRelayGate(capture:recording,attempt:attempt,current:freshGrant)
    let frame=WatchRequest(kind:.audio,binding:freshGrant,captureID:recording.id,attempt:attempt,sequence:1,pcm:Data([0,0]))
    refuses("re-granted same owner/generation refuses prior PCM frames") { _=try relay.accept(frame,current:newGrant) }
    let bytes=Data([1,2,3,4]),incoming=root.appendingPathComponent("synthetic.m4a");try bytes.write(to:incoming)
    let fingerprint=try WatchJournal.fingerprint(incoming)
    var old=WatchCaptureManifest(id:UUID(),binding:legacy,createdAt:Date(),timezone:"UTC",liveText:true);old.phase = .onWatch;old.duration=1;old.bytes=fingerprint.bytes;old.sha256=fingerprint.sha256
    let received=try legacyPhone.receive(file:incoming,envelope:WatchAudioEnvelope(capture:old),context:context,isCurrent:{true})
    check(try Data(contentsOf:legacyPhone.audioURL(received))==bytes,"legacy original is still received byte-for-byte")
    _=try legacyPhone.approve(context:context,liveTextAllowed:false)
    _=try legacyPhone.approve(context:context,liveTextAllowed:true)
    try legacyPhone.markStaged(id:old.id,context:context);try legacyPhone.markSynced(id:old.id,context:context,version:1)
    let retained=try legacyPhone.originals(context:context).first!
    check(retained.textPhase == .off,"regrant cannot automatically queue old original transcription")
    check(retained.capture==old,"permission updates never rewrite original capture manifest")
    check(try Data(contentsOf:legacyPhone.audioURL(retained))==bytes,"permission updates preserve original audio")
    let current=try legacyPhone.connect(context:context,paired:true,installed:true,liveTextAllowed:true)!
    var queued=WatchCaptureManifest(id:UUID(),binding:current,createdAt:Date(),timezone:"UTC",liveText:true)
    queued.phase = .onWatch;queued.duration=1;queued.bytes=fingerprint.bytes;queued.sha256=fingerprint.sha256
    let pending=try legacyPhone.receive(file:incoming,envelope:WatchAudioEnvelope(capture:queued),context:context,isCurrent:{true})
    try legacyPhone.markStaged(id:queued.id,context:context);try legacyPhone.markSynced(id:queued.id,context:context,version:1)
    check(try legacyPhone.originals(context:context).first(where:{$0.id==queued.id})?.textPhase == .queued,"current consent can queue its own newly captured audio")
    try legacyPhone.setText(id:queued.id,context:context,phase:.transcribing)
    _=try legacyPhone.connect(context:context,paired:true,installed:true,liveTextAllowed:false)
    check(try legacyPhone.originals(context:context).first(where:{$0.id==queued.id})?.textPhase == .off,"revocation immediately retires current-policy pending text")
    _=try legacyPhone.connect(context:context,paired:true,installed:true,liveTextAllowed:true)
    check(try !legacyPhone.allowsText(for:queued,context:context),"regrant cannot dispatch a retired current-policy capture")
    let stayed=try legacyPhone.originals(context:context).first(where:{$0.id==queued.id})!
    check(stayed.textPhase == .off&&stayed.capture==queued,"current-policy capture and retired state stay unchanged after regrant")
    check(try Data(contentsOf:legacyPhone.audioURL(pending))==bytes,"current-policy revocation preserves its original bytes")

    // Revocation can precede the first phone receipt. The Watch has already
    // saved queued/revision 0, so an authoritative off receipt must advance it.
    let firstPhone=WatchPhoneStore(root:root.appendingPathComponent("first-sync-phone"))
    let firstWatch=WatchJournal(root:root.appendingPathComponent("first-sync-watch"))
    let initialBinding=try firstPhone.connect(context:context,paired:true,installed:true,liveTextAllowed:true)!
    try firstWatch.activate(initialBinding)
    let draft=try firstWatch.begin(liveText:true)
    try bytes.write(to:firstWatch.audioURL(draft))
    let finished=try firstWatch.finish(id:draft.id,duration:1)
    check(finished.textPhase == .queued&&finished.textRevision == 0,"Watch saves its initial pending intent before any phone receipt")
    let revoked=try firstPhone.connect(context:context,paired:true,installed:true,liveTextAllowed:false)!
    try firstWatch.activate(revoked)
    let firstOriginal=try firstPhone.receive(file:firstWatch.audioURL(finished),envelope:WatchAudioEnvelope(capture:finished),context:context,isCurrent:{true})
    try firstPhone.markStaged(id:finished.id,context:context)
    try firstPhone.markSynced(id:finished.id,context:context,version:1)
    try firstPhone.setText(id:finished.id,context:context,phase:.off)
    let offReceipt=try firstPhone.receipt(id:finished.id,context:context)
    check(offReceipt.textPhase == .off&&offReceipt.textRevision > finished.textRevision,"initial denied text receipt advances beyond Watch pending revision")
    try firstPhone.markSynced(id:finished.id,context:context,version:1)
    check(try firstPhone.receipt(id:finished.id,context:context).textRevision == offReceipt.textRevision,"duplicate denied sync does not churn the text revision")
    let restoredBinding=try firstPhone.connect(context:context,paired:true,installed:true,liveTextAllowed:true)!
    try firstWatch.activate(restoredBinding)
    try firstPhone.markSynced(id:finished.id,context:context,version:1)
    let afterGrant=try firstPhone.receipt(id:finished.id,context:context)
    check(afterGrant.textPhase == .off&&afterGrant.textRevision == offReceipt.textRevision,"later grant never requeues the initial denied capture")
    try firstWatch.apply(offReceipt)
    let acknowledged=try firstWatch.records(binding:restoredBinding).first!
    check(acknowledged.phase == .synced&&acknowledged.textPhase == .off,"Watch clears initial pending text after revocation before first sync")
    check(acknowledged.binding==finished.binding&&acknowledged.liveText==finished.liveText,"off receipt preserves the original capture permission intent")
    check(try Data(contentsOf:firstPhone.audioURL(firstOriginal))==bytes,"first sync with text denied preserves the phone original bytes")
    check(try Data(contentsOf:firstWatch.audioURL(acknowledged))==bytes,"first sync with text denied preserves the Watch original bytes")
    print("Watch privacy: \(checks) assertions, \(failures) failures")
    if failures>0 { exit(1) }
  }
}
