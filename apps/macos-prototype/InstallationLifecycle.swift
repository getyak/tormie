import Cocoa
import Security

enum InstallationPolicy {
 static let bundleID="com.cubxxw.tormie.settings-loading-proof-a4ed76d1"
 static func isInstalled(_ app:URL,home:URL=FileManager.default.homeDirectoryForCurrentUser)->Bool {
  let parent=app.standardizedFileURL.deletingLastPathComponent().path
  return parent=="/Applications" || parent==home.appendingPathComponent("Applications").standardizedFileURL.path
 }
 static func canReplace(identifier:String?,currentTeam:String?,incomingTeam:String?,oldVersion:String,newVersion:String)->Bool{
  identifier==bundleID && currentTeam != nil && currentTeam==incomingTeam && oldVersion.compare(newVersion,options:.numeric) != .orderedDescending
 }
 static func isHandoffProcess(pid:pid_t,expectedPID:pid_t?,sourceInstalled:Bool,sourceTeam:String?,incomingTeam:String?)->Bool{
  pid==expectedPID && !sourceInstalled && sourceTeam != nil && sourceTeam==incomingTeam
 }
}

/// Rechecks the exact destination after staging; rollback never deletes a new occupant.
final class InstallationTransaction {
 let destination:URL,backup:URL,installedStamp:String
 let previousStamp:String?
 static let fm=FileManager.default
 static func stamp(_ url:URL)->String?{
  guard let a=try? fm.attributesOfItem(atPath:url.path) else{return nil}
  return [a[.systemNumber],a[.systemFileNumber],a[.modificationDate],a[.type]].map{String(describing:$0)}.joined(separator:"|")
 }
 init(destination:URL,backup:URL,installedStamp:String,previousStamp:String?){self.destination=destination;self.backup=backup;self.installedStamp=installedStamp;self.previousStamp=previousStamp}
 static func stage(source:URL,destination:URL,validate:(URL)->Bool,canCommit:()->Bool,afterStaging:() throws->Void = {} )throws->InstallationTransaction{
  let parent=destination.deletingLastPathComponent(),ticket=UUID().uuidString,previous=stamp(destination)
  try fm.createDirectory(at:parent,withIntermediateDirectories:true)
  guard (try parent.resourceValues(forKeys:[.isSymbolicLinkKey])).isSymbolicLink != true else{throw NSError(domain:"TormieInstall",code:1)}
  let staging=parent.appendingPathComponent(".Tormie-install-"+ticket+".app"),backup=parent.appendingPathComponent(".Tormie-previous-"+ticket+".app")
  var moved=false
  do{
   try fm.copyItem(at:source,to:staging);try afterStaging()
   guard validate(staging),stamp(destination)==previous,canCommit(),previous==nil || validate(destination) else{throw NSError(domain:"TormieInstall",code:2)}
   if previous != nil {try fm.moveItem(at:destination,to:backup);moved=true}
   try fm.moveItem(at:staging,to:destination)
   guard let installed=stamp(destination) else{throw NSError(domain:"TormieInstall",code:3)}
   return InstallationTransaction(destination:destination,backup:backup,installedStamp:installed,previousStamp:previous)
  }catch{
   try? fm.removeItem(at:staging)
   if moved && stamp(destination)==nil {try? fm.moveItem(at:backup,to:destination)}
   throw error
  }
 }
 func rollback(){
  guard Self.stamp(destination)==installedStamp else{return}
  try? Self.fm.removeItem(at:destination)
  if previousStamp != nil && Self.stamp(backup)==previousStamp {try? Self.fm.moveItem(at:backup,to:destination)}
 }
 func finish(){if let previousStamp=previousStamp,Self.stamp(backup)==previousStamp{try? Self.fm.removeItem(at:backup)}}
}

enum InstallationLifecycle {
 static let runtimeOverrideKeys:Set<String>=["data","service","pi","codex","claude","piModelKey","sessionNamespace"]
 static var preferences:UserDefaults{Bundle.main.bundleIdentifier==InstallationPolicy.bundleID ? .standard:UserDefaults(suiteName:InstallationPolicy.bundleID)!}
 static func filteredRuntimeSettings(_ settings:[String:String])->[String:String]{settings.filter{runtimeOverrideKeys.contains($0.key) && !$0.value.isEmpty && $0.value.count<4096 && !$0.value.unicodeScalars.contains(where:{$0.value<32})}}
 static func preservedRuntimeSettings()->[String:String]{filteredRuntimeSettings((preferences.dictionary(forKey:"LocalRuntimeOverrides.v1") as? [String:String]) ?? [:])}
 static func preserveRuntimeSettings(_ app:URL){
  guard Bundle(url:app)?.bundleIdentifier==InstallationPolicy.bundleID,
   let bytes=try? Data(contentsOf:app.appendingPathComponent("Contents/Resources/runtime.json")),
   let settings=try? JSONSerialization.jsonObject(with:bytes) as? [String:String] else{return}
  let merged=filteredRuntimeSettings(settings).merging(preservedRuntimeSettings()){_,kept in kept}
  preferences.set(merged,forKey:"LocalRuntimeOverrides.v1");preferences.synchronize()
 }
 static func team(_ url:URL)->String?{
  var code:SecStaticCode?;guard SecStaticCodeCreateWithPath(url as CFURL,[],&code)==errSecSuccess,let code=code,SecStaticCodeCheckValidity(code,SecCSFlags(rawValue:kSecCSStrictValidate),nil)==errSecSuccess else{return nil}
  var info:CFDictionary?;guard SecCodeCopySigningInformation(code,SecCSFlags(rawValue:kSecCSSigningInformation),&info)==errSecSuccess else{return nil}
  return (info as? [String:Any])?[kSecCodeInfoTeamIdentifier as String] as? String
 }
 static func otherDesks(excludingInstaller expected:pid_t?=nil)->[NSRunningApplication]{
  let incoming=team(Bundle.main.bundleURL)
  return NSRunningApplication.runningApplications(withBundleIdentifier:InstallationPolicy.bundleID).filter{app in
   guard app.processIdentifier != ProcessInfo.processInfo.processIdentifier else{return false}
   guard let url=app.bundleURL else{return true}
   return !InstallationPolicy.isHandoffProcess(pid:app.processIdentifier,expectedPID:expected,sourceInstalled:InstallationPolicy.isInstalled(url),sourceTeam:team(url),incomingTeam:incoming)
  }
 }
 /// Runs before any helper/profile access. Returns false while installation owns launch.
 static func prepareLaunch()->Bool{
  let source=Bundle.main.bundleURL.standardizedFileURL
  if ProcessInfo.processInfo.environment["TORMIE_ALLOW_UNINSTALLED"]=="1"{return true}
  if InstallationPolicy.isInstalled(source){
   let args=ProcessInfo.processInfo.arguments,index=args.firstIndex(of:"--tormie-installer-pid")
   let expected=index.flatMap{$0+1<args.count ? Int32(args[$0+1]):nil}
   if let running=otherDesks(excludingInstaller:expected).first{running.activate(options:.activateAllWindows);NSApp.terminate(nil);return false}
   return true
  }
  let fm=FileManager.default,home=fm.homeDirectoryForCurrentUser
  let user=home.appendingPathComponent("Applications/Tormie.app"),system=URL(fileURLWithPath:"/Applications/Tormie.app")
  let destination=fm.fileExists(atPath:user.path) ? user : (fm.isWritableFile(atPath:"/Applications") ? system:user)
  guard let incomingTeam=team(source) else{let a=NSAlert();a.messageText="This download could not be verified";a.informativeText="Use a signed Tormie download. No files were moved.";a.runModal();NSApp.terminate(nil);return false}
  if let running=otherDesks().first{
   let a=NSAlert();a.messageText="Finish your work before updating";a.informativeText="Quit the other Tormie window, then open this installer again. Your desk stays.";a.addButton(withTitle:"Show installed Tormie");a.addButton(withTitle:"Cancel");if a.runModal() == .alertFirstButtonReturn{running.activate(options:.activateAllWindows)};NSApp.terminate(nil);return false
  }
  func eligible(_ url:URL)->Bool{
   let bundle=Bundle(url:url)
   return InstallationPolicy.canReplace(identifier:bundle?.bundleIdentifier,currentTeam:team(url),incomingTeam:incomingTeam,oldVersion:bundle?.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "0",newVersion:Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "0")
  }
  if fm.fileExists(atPath:destination.path) && !eligible(destination){
   let old=Bundle(url:destination),legacy=old?.bundleIdentifier==InstallationPolicy.bundleID && old?.object(forInfoDictionaryKey:"CFBundleExecutable") as? String=="TormiePiPrototype" && team(destination)==nil
   let a=NSAlert();a.messageText=legacy ? "Keep your earlier Tormie setup":"Tormie is already installed"
   a.informativeText=legacy ? "This earlier preview needs a Finder replacement. Keep its local data location, service and model settings first, then drag Tormie into Applications and choose Replace. Notes, account credentials and global Agent settings stay where they are.":"The existing app cannot be replaced automatically. Review it in Finder. Your desk has not changed."
   a.addButton(withTitle:legacy ? "Keep setup & show in Finder":"Show in Finder");a.addButton(withTitle:"Cancel")
   if a.runModal() == .alertFirstButtonReturn{if legacy{preserveRuntimeSettings(destination)};NSWorkspace.shared.activateFileViewerSelecting([destination])}
   NSApp.terminate(nil);return false
  }
  do{
   if fm.fileExists(atPath:destination.path){preserveRuntimeSettings(destination)}
   let transaction=try InstallationTransaction.stage(source:source,destination:destination,validate:eligible,canCommit:{otherDesks().isEmpty})
   let configuration=NSWorkspace.OpenConfiguration();configuration.activates=true;configuration.createsNewApplicationInstance=true;configuration.arguments=["--tormie-installer-pid",String(ProcessInfo.processInfo.processIdentifier)]
   NSWorkspace.shared.openApplication(at:destination,configuration:configuration){application,error in
    DispatchQueue.main.async{
     if error != nil || application?.bundleURL?.standardizedFileURL != destination.standardizedFileURL {
      transaction.rollback();let a=NSAlert();a.messageText="Tormie could not open";a.informativeText="Your previous app is kept or restored. Your notes and setup stay.";a.runModal()
     }else{transaction.finish()}
     NSApp.terminate(nil)
    }
   }
  }catch{
   let a=NSAlert();a.messageText="Tormie could not move to Applications";a.informativeText="The installed app changed or is busy. Your desk is kept. Quit Tormie and review the copy in Finder.";a.runModal();NSApp.terminate(nil)
  }
  return false
 }
}
