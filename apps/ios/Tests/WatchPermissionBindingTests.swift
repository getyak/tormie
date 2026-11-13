import Foundation

@main @MainActor struct WatchPermissionBindingTests {
  static func main() throws {
    let root=FileManager.default.temporaryDirectory.appendingPathComponent("watch-store-permission-"+UUID().uuidString)
    let suite="com.tormie.synthetic.watch-permission."+UUID().uuidString
    let defaults=UserDefaults(suiteName:suite)!
    defer { defaults.removePersistentDomain(forName:suite);try? FileManager.default.removeItem(at:root) }
    let store=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("cache"))),endpointDefaults:defaults,endpointBundleID:"synthetic",endpointOverride:"https://synthetic.example.invalid")
    let a=ServiceUser(id:UUID(),email:"watch-a@example.invalid"),b=ServiceUser(id:UUID(),email:"watch-b@example.invalid")
    let origin=URL(string:"https://synthetic.example.invalid")!,phone=WatchPhoneStore(root:root.appendingPathComponent("phone"))
    let accountA=try SystemCaptureAccount(origin:origin.absoluteString,userID:a.id),accountB=try SystemCaptureAccount(origin:origin.absoluteString,userID:b.id)
    var context=SystemCaptureContext(account:accountA,generation:UUID(),expiresAt:.distantFuture)
    var binding:WatchBinding?,changes=0,checks=0
    func check(_ value:Bool,_ label:String){checks+=1;if !value {print("FAIL: "+label);exit(1)}}
    func config(_ enabled:Bool) throws ->ServiceConfig {
      let raw:[String:Any]=["auth":["mode":"server","providers":["email":true]],"capabilities":["ai":true,"voice":true,"sync":true],"voice":["provider":"doubao","live_captions":enabled]]
      let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
      return try decoder.decode(ServiceConfig.self,from:JSONSerialization.data(withJSONObject:raw))
    }
    func privacy(_ user:ServiceUser,_ allowed:Bool) throws ->ProcessingPrivacy {
      let raw:[String:Any]=["user_id":user.id.uuidString,"ai_processing":false,"voice_transcription":allowed,"disclosure":["version":"synthetic","ai":["provider":"Synthetic","description":"Synthetic"],"voice":["provider":"Synthetic","description":"Synthetic"],"terms":"Synthetic","policy_url":"https://synthetic.example.invalid/privacy"]]
      let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
      return try decoder.decode(ProcessingPrivacy.self,from:JSONSerialization.data(withJSONObject:raw))
    }
    // The same synchronous store callback used by WatchPhoneBridge binds the real
    // persisted inbox. No SwiftUI task, WCSession, network or model is involved.
    func refresh(){changes+=1;binding=try! phone.connect(context:context,paired:true,installed:true,liveTextAllowed:store.canUseLiveCaptions)}
    store.session=ServiceSession(user:a,accessToken:"synthetic-a")
    store.state=CachedWorkspace(identity:try WorkspaceIdentity(baseURL:origin,userID:a.id))
    store.onVoiceProcessingPermissionChange=refresh
    store.config=try config(true)
    check(changes==1&&binding?.isLiveTextAuthorized==false,"capability without loaded privacy stays off")
    store.processingPrivacy=try privacy(a,false)
    check(changes==2&&binding?.isLiveTextAuthorized==false,"loaded off privacy refreshes without hello")
    store.processingPrivacy=try privacy(a,true)
    check(changes==3&&binding?.isLiveTextAuthorized==true,"explicit audio grant refreshes immediately")
    let granted=binding!,capture=WatchCaptureManifest(id:UUID(),binding:granted,createdAt:Date(),timezone:"UTC",liveText:true)
    check(try phone.allowsText(for:capture,context:context),"current granted capture can request text")
    store.processingPrivacy=nil
    check(changes==4&&binding?.isLiveTextAuthorized==false,"unknown privacy revokes binding immediately")
    check(try !phone.allowsText(for:capture,context:context),"old granted capture stops when privacy becomes unknown")
    store.processingPrivacy=try privacy(a,true)
    check(binding?.isLiveTextAuthorized==true&&binding?.id != granted.id,"regrant starts a distinct permission period")
    check(try !phone.allowsText(for:capture,context:context),"regrant cannot authorize old capture")
    store.config=try config(false)
    check(binding?.isLiveTextAuthorized==false,"live capability removal refreshes off")
    store.config=try config(true)
    check(binding?.isLiveTextAuthorized==true,"restored capability creates a new current grant period")
    check(try !phone.allowsText(for:capture,context:context),"capability reconnect never revives old capture")
    store.processingPrivacy=try privacy(b,true)
    check(binding?.isLiveTextAuthorized==false,"another account privacy cannot grant current owner")
    store.processingPrivacy=try privacy(a,true)
    let aBinding=binding!
    store.session=ServiceSession(user:b,accessToken:"synthetic-b")
    store.state=CachedWorkspace(identity:try WorkspaceIdentity(baseURL:origin,userID:b.id))
    context=SystemCaptureContext(account:accountB,generation:UUID(),expiresAt:.distantFuture);refresh()
    check(binding?.account==accountB&&binding?.isLiveTextAuthorized==false,"account switch does not inherit A grant")
    store.processingPrivacy=try privacy(b,false)
    check(binding?.isLiveTextAuthorized==false,"B verified off stays off")
    store.processingPrivacy=try privacy(b,true)
    check(binding?.isLiveTextAuthorized==true,"B must receive its own verified permission")
    let oldA=WatchCaptureManifest(id:UUID(),binding:aBinding,createdAt:Date(),timezone:"UTC",liveText:true)
    check(try !phone.allowsText(for:oldA,context:context),"A capture never authorizes B relay")
    let previous=binding!.id;refresh();check(binding?.id==previous,"same verified reconnect reuses current binding")
    print("Watch permission/store binding: \(checks) assertions passed")
  }
}
