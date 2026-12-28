import Cocoa
import Darwin

// Disposable child: waits for this app and its owned runtime to exit before removal.
@main struct UninstallHelper {
 static let systemApp = "/Applications/Tormie.app"
 static let packageID = "com.cubxxw.tormie.mac-app"

 static func main() {
  guard CommandLine.arguments.count==4,let parent=Int32(CommandLine.arguments[2]),let runtime=Int32(CommandLine.arguments[3]),parent>1 else{exit(2)}
  let app=URL(fileURLWithPath:CommandLine.arguments[1]).standardizedFileURL
  let allowed=[URL(fileURLWithPath:"/Applications"),FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")]
  guard allowed.contains(app.deletingLastPathComponent()),app.pathExtension=="app",Bundle(url:app)?.bundleIdentifier=="com.cubxxw.tormie.pi-prototype" else{exit(2)}
  for _ in 0..<150 {
   let appAlive=kill(parent,0)==0,runtimeAlive=runtime>1 && kill(runtime,0)==0
   if !appAlive && !runtimeAlive {
    let fm = FileManager.default
    do {
     if app.path == systemApp && hasPackageReceipt() {
      guard removeSystemPackage() else { showFailure(systemPackage: true); exit(1) }
     } else {
      var trashed:NSURL?
      try fm.trashItem(at:app,resultingItemURL:&trashed)
     }
     do { try TerminalIntegration(app: app).removeAppLinks() }
     catch {
      NSApplication.shared.setActivationPolicy(.accessory)
      let alert = NSAlert()
      alert.messageText = "Tormie was removed"
      alert.informativeText = "Check ~/.local/bin/tormie and ~/.agents/skills/tormie-cli for links to the removed app."
      alert.runModal()
      exit(1)
     }
     exit(0)
    }
    catch{showFailure();exit(1)}
   }
   usleep(200000)
  }
  showFailure();exit(1)
 }
 static func hasPackageReceipt() -> Bool {
  let process = Process()
  process.executableURL = URL(fileURLWithPath:"/usr/sbin/pkgutil")
  process.arguments = ["--pkg-info",packageID]
  process.standardOutput = FileHandle.nullDevice
  process.standardError = FileHandle.nullDevice
  do { try process.run(); process.waitUntilExit() } catch { return false }
  return process.terminationStatus == 0
 }

 static func removeSystemPackage() -> Bool {
  // The command is embedded in the signed helper. It takes no paths or shell
  // text from the app, the account, or the caller when asking for authorization.
  let command = "set -eu\n" + systemPackageLifecycle + "\npkg_uninstall /"
  let process = Process()
  process.executableURL = URL(fileURLWithPath:"/usr/bin/osascript")
  process.arguments = ["-e", """
   on run argv
    do shell script (item 1 of argv) with administrator privileges
   end run
   """,command]
  process.standardOutput = FileHandle.nullDevice
  process.standardError = FileHandle.nullDevice
  do { try process.run(); process.waitUntilExit() } catch { return false }
  return process.terminationStatus == 0
 }

 static func showFailure(systemPackage: Bool = false){
  NSApplication.shared.setActivationPolicy(.accessory)
  let alert=NSAlert();alert.messageText="Tormie’s data was kept"
  alert.informativeText = systemPackage
   ? "The system installation could not be removed. Quit any remaining Tormie work, then open Tormie and try Prepare for Reinstall again with administrator authorization."
   : "The app could not be moved to Trash automatically. Quit any remaining Tormie work, then move the app to Trash in Finder."
  alert.addButton(withTitle:"OK");alert.runModal()
 }
}
