import Cocoa
import QuartzCore
import Security

enum InstallationPolicy {
 static let bundleID="com.cubxxw.tormie.pi-prototype"
 static let appName="Tormie.app"
 static func isInstalled(_ app:URL,home:URL=FileManager.default.homeDirectoryForCurrentUser)->Bool {
  let canonical=app.standardizedFileURL
  guard canonical.lastPathComponent==appName else{return false}
  let parent=canonical.deletingLastPathComponent().path
  return parent=="/Applications" || parent==home.appendingPathComponent("Applications").standardizedFileURL.path
 }
 static func destination(home:URL, system:URL, exists:(URL)->Bool, systemWritable:Bool)->URL {
  let userApp=home.appendingPathComponent("Applications").appendingPathComponent(appName)
  let systemApp=system.appendingPathComponent(appName)
  if exists(userApp) {return userApp}
  if exists(systemApp) {return systemApp}
  return systemWritable ? systemApp:userApp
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
 @discardableResult func rollback()->Bool{
  guard Self.stamp(destination)==installedStamp else{return false}
  guard let previousStamp else{return (try? Self.fm.removeItem(at:destination)) != nil}
  guard Self.stamp(backup)==previousStamp else{return false}
  let rejected=destination.deletingLastPathComponent().appendingPathComponent(".Tormie-rejected-"+UUID().uuidString+".app")
  do{
   try Self.fm.moveItem(at:destination,to:rejected)
   do{try Self.fm.moveItem(at:backup,to:destination)}
   catch{try? Self.fm.moveItem(at:rejected,to:destination);return false}
   try? Self.fm.removeItem(at:rejected)
   return true
  }catch{return false}
 }
 func finish(){if let previousStamp=previousStamp,Self.stamp(backup)==previousStamp{try? Self.fm.removeItem(at:backup)}}
}

private final class InstallationProgress {
 let window: NSWindow
 let status = NSTextField(labelWithString: "Copying the verified app…")

 init(destination: URL) {
  let width: CGFloat = 420, height: CGFloat = 254
  let frame = NSRect(x: 0, y: 0, width: width, height: height)
  window = NSWindow(contentRect: frame, styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
  window.title = "Installing Tormie"
  window.titleVisibility = .hidden
  window.titlebarAppearsTransparent = true
  let surface = NSVisualEffectView(frame: frame)
  surface.material = .windowBackground
  surface.blendingMode = .withinWindow
  window.contentView = surface

  let plate = NSView(frame: NSRect(x: 169, y: 139, width: 82, height: 82))
  plate.wantsLayer = true
  let layer = plate.layer
  layer?.cornerRadius = 22
  layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(0.14).cgColor
  layer?.borderWidth = 1
  layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(0.24).cgColor
  layer?.shadowColor = NSColor.controlAccentColor.cgColor
  layer?.shadowOpacity = 0.23
  layer?.shadowRadius = 16
  layer?.shadowOffset = CGSize(width: 0, height: -6)
  surface.addSubview(plate)
  let icon = NSImageView(frame: NSRect(x: 9, y: 9, width: 64, height: 64))
  icon.image = NSApp.applicationIconImage
  icon.imageScaling = .scaleProportionallyUpOrDown
  plate.addSubview(icon)

  let heading = NSTextField(labelWithString: "Installing Tormie")
  heading.font = .systemFont(ofSize: 23, weight: .semibold)
  heading.alignment = .center
  heading.frame = NSRect(x: 20, y: 103, width: width - 40, height: 30)
  surface.addSubview(heading)
  status.alignment = .center
  status.textColor = .secondaryLabelColor
  status.frame = NSRect(x: 20, y: 76, width: width - 40, height: 20)
  surface.addSubview(status)
  let progress = NSProgressIndicator(frame: NSRect(x: 104, y: 52, width: 212, height: 10))
  progress.style = .bar
  progress.isIndeterminate = true
  progress.setAccessibilityLabel("Installation progress")
  surface.addSubview(progress)
  progress.startAnimation(nil)
  let placement = NSTextField(labelWithString: destination.path.replacingOccurrences(of: FileManager.default.homeDirectoryForCurrentUser.path + "/", with: "~/", options: .anchored))
  placement.alignment = .center
  placement.font = .systemFont(ofSize: 11)
  placement.textColor = .secondaryLabelColor
  placement.frame = NSRect(x: 20, y: 23, width: width - 40, height: 17)
  surface.addSubview(placement)

  window.center()
  window.makeKeyAndOrderFront(nil)
  NSApp.activate(ignoringOtherApps: true)
  if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
   var perspective = CATransform3DIdentity
   perspective.m34 = -1 / 480
   let entrance = CABasicAnimation(keyPath: "transform")
   entrance.fromValue = NSValue(caTransform3D: CATransform3DScale(CATransform3DRotate(perspective, -.pi / 7, 1, 0.5, 0), 0.84, 0.84, 1))
   entrance.toValue = NSValue(caTransform3D: CATransform3DIdentity)
   entrance.duration = 0.42
   entrance.timingFunction = CAMediaTimingFunction(name: .easeOut)
   layer?.add(entrance, forKey: "installation-entrance")
  }
 }
}

enum InstallationLifecycle {
 private(set) static var isInstalling = false
 private static var didMarkWorkspaceReady = false
 private static func argument(after name:String)->String?{
  let args=ProcessInfo.processInfo.arguments
  guard let index=args.firstIndex(of:name),args.indices.contains(index+1) else{return nil}
  return args[index+1]
 }
 private static func readinessMarker(_ ticket:UUID)->URL{
  FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Caches/com.cubxxw.tormie.installation")
   .appendingPathComponent(ticket.uuidString+".ready")
 }
 static func markWorkspaceReady(){
  guard !didMarkWorkspaceReady,InstallationPolicy.isInstalled(Bundle.main.bundleURL),
   let ticket=argument(after:"--tormie-install-receipt").flatMap(UUID.init(uuidString:)),
   let installerPID=argument(after:"--tormie-installer-pid").flatMap(Int32.init),
   let installer=NSRunningApplication(processIdentifier:installerPID),!installer.isTerminated else{return}
  let marker=readinessMarker(ticket),directory=marker.deletingLastPathComponent()
  guard let values=try? directory.resourceValues(forKeys:[.isDirectoryKey,.isSymbolicLinkKey]),
   values.isDirectory==true && values.isSymbolicLink != true else{return}
  do{
   try Data(String(ProcessInfo.processInfo.processIdentifier).utf8).write(to:marker,options:.atomic)
   didMarkWorkspaceReady=true
  }catch{}
 }
 private static func awaitWorkspace(_ application:NSRunningApplication, marker:URL, transaction:InstallationTransaction,
  progress:InstallationProgress, restoreSettings:@escaping ()->Void){
  let deadline=Date().addingTimeInterval(20)
  Timer.scheduledTimer(withTimeInterval:0.2,repeats:true){timer in
   let ready=(try? String(contentsOf:marker,encoding:.utf8))==String(application.processIdentifier)
   guard application.isTerminated||ready||Date()>=deadline else{return}
   timer.invalidate()
   if ready && !application.isTerminated{
    transaction.finish()
    endInstallation(progress:progress,marker:marker)
   }else{
    let restored=application.isTerminated && transaction.rollback()
    if restored{restoreSettings()}
    endInstallation(progress:progress,marker:marker,title:"Tormie did not finish opening",
     detail:restored ? "The installation was rolled back." : "The previous app is retained for recovery if one was installed.")
   }
  }
 }
 private static func endInstallation(progress:InstallationProgress,marker:URL,title:String?=nil,detail:String=""){
  try? FileManager.default.removeItem(at:marker)
  progress.window.orderOut(nil)
  if let title{
   let alert=NSAlert();alert.messageText=title;alert.informativeText=detail;alert.runModal()
  }
  isInstalling=false
  NSApp.terminate(nil)
 }
 static let runtimeOverrideKeys:Set<String>=["data","service","pi","codex","claude","piModelKey","sessionNamespace"]
 static var preferences:UserDefaults{Bundle.main.bundleIdentifier==InstallationPolicy.bundleID ? .standard:UserDefaults(suiteName:InstallationPolicy.bundleID)!}
 static func filteredRuntimeSettings(_ settings:[String:String])->[String:String]{settings.filter{runtimeOverrideKeys.contains($0.key) && !$0.value.isEmpty && $0.value.count<4096 && !$0.value.unicodeScalars.contains(where:{$0.value<32})}}
 static func preservedRuntimeSettings(in defaults:UserDefaults=preferences)->[String:String]{filteredRuntimeSettings((defaults.dictionary(forKey:"LocalRuntimeOverrides.v1") as? [String:String]) ?? [:])}
 static func preserveRuntimeSettings(_ app:URL,in defaults:UserDefaults=preferences){
  guard Bundle(url:app)?.bundleIdentifier==InstallationPolicy.bundleID,
   let bytes=try? Data(contentsOf:app.appendingPathComponent("Contents/Resources/runtime.json")),
   let settings=try? JSONSerialization.jsonObject(with:bytes) as? [String:String] else{return}
  let merged=filteredRuntimeSettings(settings).merging(preservedRuntimeSettings(in:defaults)){_,kept in kept}
  defaults.set(merged,forKey:"LocalRuntimeOverrides.v1");defaults.synchronize()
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
   let expected=argument(after:"--tormie-installer-pid").flatMap(Int32.init)
   if let running=otherDesks(excludingInstaller:expected).first{running.activate(options:.activateAllWindows);NSApp.terminate(nil);return false}
   return true
  }
  let fm=FileManager.default,home=fm.homeDirectoryForCurrentUser
  let destination=InstallationPolicy.destination(home:home,system:URL(fileURLWithPath:"/Applications"),
   exists:{fm.fileExists(atPath:$0.path)},systemWritable:fm.isWritableFile(atPath:"/Applications"))
  guard let incomingTeam=team(source) else{let a=NSAlert();a.messageText="This download could not be verified";a.informativeText="Use a signed Tormie download. No files were moved.";a.runModal();NSApp.terminate(nil);return false}
  let incomingBuild=Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "0"
  if let running=otherDesks().first{
   let a=NSAlert();a.messageText="Finish your work before updating";a.informativeText="Quit the other Tormie window, then open this installer again. Your desk stays.";a.addButton(withTitle:"Show installed Tormie");a.addButton(withTitle:"Cancel");if a.runModal() == .alertFirstButtonReturn{running.activate(options:.activateAllWindows)};NSApp.terminate(nil);return false
  }
  func eligible(_ url:URL)->Bool{
   let bundle=Bundle(url:url)
   return InstallationPolicy.canReplace(identifier:bundle?.bundleIdentifier,currentTeam:team(url),incomingTeam:incomingTeam,oldVersion:bundle?.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "0",newVersion:incomingBuild)
  }
  if fm.fileExists(atPath:destination.path) && !eligible(destination){
   let old=Bundle(url:destination),legacy=old?.bundleIdentifier==InstallationPolicy.bundleID && old?.object(forInfoDictionaryKey:"CFBundleExecutable") as? String=="TormiePiPrototype" && team(destination)==nil
   let a=NSAlert();a.messageText=legacy ? "Keep your earlier Tormie setup":"Tormie is already installed"
   a.informativeText=legacy ? "This earlier preview needs a Finder replacement. Keep its local data location, service and model settings first, then drag Tormie into Applications and choose Replace. Notes, account credentials and global Agent settings stay where they are.":"The existing app cannot be replaced automatically. Review it in Finder. Your desk has not changed."
   a.addButton(withTitle:legacy ? "Keep setup & show in Finder":"Show in Finder");a.addButton(withTitle:"Cancel")
   if a.runModal() == .alertFirstButtonReturn{if legacy{preserveRuntimeSettings(destination)};NSWorkspace.shared.activateFileViewerSelecting([destination])}
   NSApp.terminate(nil);return false
  }
  let ticket=UUID(),marker=readinessMarker(ticket)
  let handoffs=marker.deletingLastPathComponent()
  do{
   try fm.createDirectory(at:handoffs,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
   guard try handoffs.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true else{throw CocoaError(.fileWriteInvalidFileName)}
  }catch{
   let a=NSAlert();a.messageText="Tormie could not prepare the update";a.informativeText="The installed app is still available.";a.runModal();NSApp.terminate(nil);return false
  }
  isInstalling=true
  let progress = InstallationProgress(destination: destination)
  DispatchQueue.global(qos: .userInitiated).async {
   let result = Result {
    try InstallationTransaction.stage(source:source,destination:destination,validate:{url in
     let build=Bundle(url:url)?.object(forInfoDictionaryKey:"CFBundleVersion") as? String
     return eligible(url) && (url==destination || build==incomingBuild)
    },
     canCommit:{DispatchQueue.main.sync {otherDesks().isEmpty}})
   }
   DispatchQueue.main.async {
    switch result {
    case .success(let transaction):
     let settingsKey="LocalRuntimeOverrides.v1",defaults=preferences
     let oldSettings=defaults.dictionary(forKey:settingsKey)
     if transaction.previousStamp != nil{preserveRuntimeSettings(transaction.backup,in:defaults)}
     let appliedSettings=defaults.dictionary(forKey:settingsKey)
     let restoreSettings={
      guard NSDictionary(dictionary:defaults.dictionary(forKey:settingsKey) ?? [:]).isEqual(to:appliedSettings ?? [:]) else{return}
      if let oldSettings{defaults.set(oldSettings,forKey:settingsKey)}else{defaults.removeObject(forKey:settingsKey)}
      defaults.synchronize()
     }
     progress.status.stringValue = "Opening Tormie…"
     let configuration=NSWorkspace.OpenConfiguration();configuration.activates=true;configuration.createsNewApplicationInstance=true
     configuration.arguments=["--tormie-installer-pid",String(ProcessInfo.processInfo.processIdentifier),"--tormie-install-receipt",ticket.uuidString]
     NSWorkspace.shared.openApplication(at:destination,configuration:configuration){application,error in
      DispatchQueue.main.async{
       guard let application,error==nil,application.bundleURL?.standardizedFileURL==destination.standardizedFileURL else{
        let restored=transaction.rollback()
        if restored{restoreSettings()}
        endInstallation(progress:progress,marker:marker,title:"Tormie could not open",
         detail:restored ? "The installation was rolled back." : "The previous app is retained for recovery if one was installed.")
        return
       }
       awaitWorkspace(application,marker:marker,transaction:transaction,progress:progress,restoreSettings:restoreSettings)
      }
     }
    case .failure:
     endInstallation(progress:progress,marker:marker,title:"Tormie could not move to Applications",
      detail:"The installed app changed or is busy. Quit Tormie and run the installer again.")
    }
   }
  }
  return false
 }
}
