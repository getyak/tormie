import Cocoa
import Security

enum InstallationPolicy {
 static let bundleID="com.cubxxw.tormie.pi-prototype"
 static func isInstalled(_ app:URL,home:URL=FileManager.default.homeDirectoryForCurrentUser)->Bool {
  let parent=app.standardizedFileURL.deletingLastPathComponent().path
  return parent=="/Applications" || parent==home.appendingPathComponent("Applications").standardizedFileURL.path
 }
 static func canReplace(identifier:String?,currentTeam:String?,incomingTeam:String?,oldVersion:String,newVersion:String)->Bool{
  identifier==bundleID && currentTeam != nil && currentTeam==incomingTeam && oldVersion.compare(newVersion,options:.numeric) != .orderedDescending
 }
}

enum InstallationLifecycle {
 static let runtimeOverrideKeys:Set<String>=["data","service","pi","codex","claude","piModelKey"]
 static func preservedRuntimeSettings()->[String:String]{
  ((UserDefaults.standard.dictionary(forKey:"LocalRuntimeOverrides.v1") as? [String:String]) ?? [:]).filter{runtimeOverrideKeys.contains($0.key)}
 }
 static func preserveRuntimeSettings(_ app:URL){
  guard Bundle(url:app)?.bundleIdentifier==InstallationPolicy.bundleID,
   let bytes=try? Data(contentsOf:app.appendingPathComponent("Contents/Resources/runtime.json")),
   let settings=try? JSONSerialization.jsonObject(with:bytes) as? [String:String] else{return}
  let local=settings.filter{runtimeOverrideKeys.contains($0.key) && !$0.value.isEmpty && $0.value.count<4096 && !$0.value.unicodeScalars.contains(where:{$0.value<32})}
  let merged=local.merging(preservedRuntimeSettings()){_,kept in kept}
  UserDefaults.standard.set(merged,forKey:"LocalRuntimeOverrides.v1");UserDefaults.standard.synchronize()
 }
 static func team(_ url:URL)->String?{
  var code:SecStaticCode?;guard SecStaticCodeCreateWithPath(url as CFURL,[],&code)==errSecSuccess,let code=code,SecStaticCodeCheckValidity(code,SecCSFlags(rawValue:kSecCSStrictValidate),nil)==errSecSuccess else{return nil}
  var info:CFDictionary?;guard SecCodeCopySigningInformation(code,SecCSFlags(rawValue:kSecCSSigningInformation),&info)==errSecSuccess else{return nil}
  return (info as? [String:Any])?[kSecCodeInfoTeamIdentifier as String] as? String
 }
 /// Runs before any helper/profile access. Returns false while installation owns launch.
 static func prepareLaunch()->Bool{
  let source=Bundle.main.bundleURL.standardizedFileURL
  if ProcessInfo.processInfo.environment["TORMIE_ALLOW_UNINSTALLED"]=="1"{return true}
  if InstallationPolicy.isInstalled(source){
   if let running=NSRunningApplication.runningApplications(withBundleIdentifier:InstallationPolicy.bundleID).first(where:{$0.processIdentifier != ProcessInfo.processInfo.processIdentifier}){running.activate(options:.activateAllWindows);NSApp.terminate(nil);return false}
   return true
  }
  let fm=FileManager.default,home=fm.homeDirectoryForCurrentUser
  let user=home.appendingPathComponent("Applications/Tormie.app"),system=URL(fileURLWithPath:"/Applications/Tormie.app")
  let destination=fm.fileExists(atPath:user.path) ? user : (fm.isWritableFile(atPath:"/Applications") ? system:user)
  let incomingTeam=team(source)
  let prior=Bundle(url:destination)
  if fm.fileExists(atPath:destination.path) {
   let can=InstallationPolicy.canReplace(identifier:prior?.bundleIdentifier,currentTeam:team(destination),incomingTeam:incomingTeam,oldVersion:prior?.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "0",newVersion:Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "0")
   if !can {
    let alert=NSAlert();alert.messageText="Tormie is already installed";alert.informativeText="The existing app cannot be replaced automatically. Your notes and settings have not changed. Quit Tormie and use Finder to review the installed copy.";alert.addButton(withTitle:"Show in Finder");alert.addButton(withTitle:"Cancel")
    if alert.runModal() == .alertFirstButtonReturn {NSWorkspace.shared.activateFileViewerSelecting([destination])}
    NSApp.terminate(nil);return false
   }
   let running=NSRunningApplication.runningApplications(withBundleIdentifier:InstallationPolicy.bundleID).filter{$0.processIdentifier != ProcessInfo.processInfo.processIdentifier}
   if !running.isEmpty {
    let alert=NSAlert();alert.messageText="Finish your work before updating";alert.informativeText="Quit the other Tormie window, then open this installer again. Saved notes and this Mac’s setup will stay.";alert.addButton(withTitle:"Show installed Tormie");alert.addButton(withTitle:"Cancel")
    if alert.runModal() == .alertFirstButtonReturn {running.first?.activate(options:.activateAllWindows)}
    NSApp.terminate(nil);return false
   }
  }
  guard incomingTeam != nil else{let alert=NSAlert();alert.messageText="This download could not be verified";alert.informativeText="Use a signed Tormie download. No files were moved.";alert.runModal();NSApp.terminate(nil);return false}
  let parent=destination.deletingLastPathComponent(),ticket=UUID().uuidString
  let staging=parent.appendingPathComponent(".Tormie-install-"+ticket+".app"),backup=parent.appendingPathComponent(".Tormie-previous-"+ticket+".app")
  var replaced=false
  do{
   try fm.createDirectory(at:parent,withIntermediateDirectories:true)
   if (try parent.resourceValues(forKeys:[.isSymbolicLinkKey])).isSymbolicLink==true {throw NSError(domain:"TormieInstall",code:1)}
   if prior?.bundleIdentifier==InstallationPolicy.bundleID {preserveRuntimeSettings(destination)}
   try fm.copyItem(at:source,to:staging)
   guard Bundle(url:staging)?.bundleIdentifier==InstallationPolicy.bundleID,team(staging)==incomingTeam else{throw NSError(domain:"TormieInstall",code:2)}
   if fm.fileExists(atPath:destination.path){try fm.moveItem(at:destination,to:backup);replaced=true}
   try fm.moveItem(at:staging,to:destination)
   let configuration=NSWorkspace.OpenConfiguration();configuration.activates=true
   NSWorkspace.shared.openApplication(at:destination,configuration:configuration){_,error in
    DispatchQueue.main.async{
     if error != nil {
      try? fm.removeItem(at:destination)
      if replaced {try? fm.moveItem(at:backup,to:destination)}
      let alert=NSAlert();alert.messageText="Tormie could not open";alert.informativeText="The previous app was restored. Your notes and settings were kept.";alert.runModal()
     }
     NSApp.terminate(nil)
    }
   }
  }catch{
   try? fm.removeItem(at:staging)
   if replaced && !fm.fileExists(atPath:destination.path){try? fm.moveItem(at:backup,to:destination)}
   let alert=NSAlert();alert.messageText="Tormie could not move to Applications";alert.informativeText="Your notes and settings have not changed. You can drag the app into Applications in Finder.";alert.runModal();NSApp.terminate(nil)
  }
  return false
 }
}
