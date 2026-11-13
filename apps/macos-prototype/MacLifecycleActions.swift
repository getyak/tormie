import Cocoa
import WebKit

extension AppDelegate {
 func lifecycleRequest(_ action:String,body:[String:Any]=[:],key:String,epoch:Int,completion:@escaping([String:Any])->Void){
  guard let origin=origin else{completion(["error":"The local desk is unavailable."]);return}
  let generation=workspaceGeneration
  webView.configuration.websiteDataStore.httpCookieStore.getAllCookies{cookies in
   guard self.nativeEpoch==epoch,self.workspaceKey==key,self.workspaceGeneration==generation else{completion(["cancelled":true]);return}
   var request=URLRequest(url:origin.appendingPathComponent("api/lifecycle/"+action));request.httpMethod=action=="inventory" ? "GET":"POST"
   request.allHTTPHeaderFields=HTTPCookie.requestHeaderFields(with:cookies.filter{$0.domain=="127.0.0.1"})
   request.setValue(key,forHTTPHeaderField:"X-Tormie-Workspace");request.setValue(String(generation),forHTTPHeaderField:"X-Tormie-Epoch")
   request.setValue(origin.absoluteString,forHTTPHeaderField:"Origin");request.setValue("1",forHTTPHeaderField:"X-Tormie-Prototype")
   request.setValue(self.nativeLifecycleSecret,forHTTPHeaderField:"X-Tormie-Native");request.setValue("application/json",forHTTPHeaderField:"Content-Type")
   if request.httpMethod=="POST"{request.httpBody=try? JSONSerialization.data(withJSONObject:body)}
   request.timeoutInterval=120
   URLSession.shared.dataTask(with:request){data,response,_ in
    DispatchQueue.main.async{
     guard let data=data,let row=try? JSONSerialization.jsonObject(with:data) as? [String:Any] else{completion(["error":"This action could not be confirmed. Your local desk is kept."]);return}
     if action=="reset",row["cleared"] as? Bool==true {completion(row);return}
     guard self.nativeEpoch==epoch,self.workspaceKey==key,self.workspaceGeneration==generation else{completion(["cancelled":true]);return}
     completion(row)
    }
   }.resume()
  }
 }
 func handleLifecycle(_ kind:String,body:[String:Any],key:String,epoch:Int,isCurrent:@escaping()->Bool,respond:@escaping([String:Any])->Void)->Bool {
  guard ["reinstallExport","reinstallClear","reinstallUninstall","reinstallPrepare"].contains(kind) else{return false}
  if kind=="reinstallPrepare"{lifecycleRequest("prepare",body:body["draft"] == nil ? [:]:["draft":body["draft"]!],key:key,epoch:epoch,completion:respond);return true}
  if kind=="reinstallExport" {
   let panel=NSSavePanel();activeShareSave?.cancel(nil);activeShareSave=panel
   panel.nameFieldStringValue="Tormie Desk "+ISO8601DateFormatter().string(from:Date()).prefix(10)+".tormiearchive"
   panel.title="Keep a copy of this desk";panel.message="Keeps this workspace’s originals, drafts, conversations and private configuration in a local archive folder. Keychain account credentials are excluded."
   panel.canCreateDirectories=true
   panel.beginSheetModal(for:window){result in
    guard result == .OK,let url=panel.url,isCurrent() else{respond(["cancelled":true]);return}
    self.lifecycleRequest("export",body:body["draft"] == nil ? ["destination":url.path]:["destination":url.path,"draft":body["draft"]!],key:key,epoch:epoch,completion:respond)
   };return true
  }
  if kind=="reinstallClear" {
   guard let receipt=body["receipt"] as? String,UUID(uuidString:receipt) != nil else{respond(["error":"Export this desk first."]);return true}
   lifecycleRequest("inventory",key:key,epoch:epoch){inventory in
    guard isCurrent(),let account=inventory["account"] as? [String:Any],let email=account["email"] as? String else{respond(["error":"Sign in online before clearing this Mac."]);return}
    let alert=NSAlert();alert.alertStyle = .warning;alert.messageText="Clear this Mac’s Tormie data?"
    alert.informativeText="Account: "+email+"\n\nYour account notes and connections stay in your account. This Mac’s local desk and grants will be cleared after the archive and device sign-out are verified. Pi, Codex and Claude global settings and external files stay."
    alert.addButton(withTitle:"Cancel");alert.addButton(withTitle:"Clear this Mac");alert.buttons.last?.hasDestructiveAction=true
    alert.beginSheetModal(for:self.window){result in
     guard result == .alertSecondButtonReturn,isCurrent() else{respond(["cancelled":true]);return}
     self.lifecycleRequest("reset",body:["receipt":receipt],key:key,epoch:epoch){result in
      if result["cleared"] as? Bool==true {respond(result);self.queueAppRemoval()}
      else{respond(result)}
     }
    }
   };return true
  }
  var preparation:[String:Any]=["intent":"uninstall"];if let draft=body["draft"]{preparation["draft"]=draft}
  lifecycleRequest("prepare",body:preparation,key:key,epoch:epoch){result in
   guard isCurrent(),result["kept"] as? Bool==true else{respond(result);return}
   if (result["activeRuns"] as? Int ?? 0)>0 {
    let alert=NSAlert();alert.messageText="Keep your desk and stop active work?";alert.informativeText="Unfinished work will be marked interrupted. Notes, drafts and execution receipts stay on this Mac."
    alert.addButton(withTitle:"Cancel");alert.addButton(withTitle:"Stop & uninstall app")
    alert.beginSheetModal(for:self.window){choice in if choice == .alertSecondButtonReturn,isCurrent(){respond(["kept":true]);self.queueAppRemoval()}else{respond(["cancelled":true])}}
   }else{respond(["kept":true]);self.queueAppRemoval()}
  }
  return true
 }
 func queueAppRemoval(){
  guard InstallationPolicy.isInstalled(Bundle.main.bundleURL),let executable=Bundle.main.url(forResource:"TormieUninstall",withExtension:nil) else{
   NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL]);NSApp.terminate(nil);return
  }
  let process=Process();process.executableURL=executable
  process.arguments=[Bundle.main.bundleURL.path,String(ProcessInfo.processInfo.processIdentifier),String(helper?.processIdentifier ?? 0)]
  process.standardInput=FileHandle.nullDevice;process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
  do{try process.run();NSApp.terminate(nil)}catch{let alert=NSAlert();alert.messageText="Your desk is kept";alert.informativeText="Quit Tormie and drag the app to Trash in Finder.";alert.runModal()}
 }
}
