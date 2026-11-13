import Cocoa
import Darwin

// Disposable child: waits for this app and its owned runtime to exit, then trashes only the app bundle.
@main struct UninstallHelper {
 static func main() {
  guard CommandLine.arguments.count==4,let parent=Int32(CommandLine.arguments[2]),let runtime=Int32(CommandLine.arguments[3]),parent>1 else{exit(2)}
  let app=URL(fileURLWithPath:CommandLine.arguments[1]).standardizedFileURL
  let allowed=[URL(fileURLWithPath:"/Applications"),FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")]
  guard allowed.contains(app.deletingLastPathComponent()),app.pathExtension=="app",Bundle(url:app)?.bundleIdentifier=="com.cubxxw.tormie.pi-prototype" else{exit(2)}
  for _ in 0..<150 {
   let appAlive=kill(parent,0)==0,runtimeAlive=runtime>1 && kill(runtime,0)==0
   if !appAlive && !runtimeAlive {
    do{var trashed:NSURL?;try FileManager.default.trashItem(at:app,resultingItemURL:&trashed);exit(0)}
    catch{showFailure();exit(1)}
   }
   usleep(200000)
  }
  showFailure();exit(1)
 }
 static func showFailure(){
  NSApplication.shared.setActivationPolicy(.accessory)
  let alert=NSAlert();alert.messageText="Tormie’s data was kept";alert.informativeText="The app could not be moved to Trash automatically. Quit any remaining Tormie work, then move the app to Trash in Finder.";alert.addButton(withTitle:"OK");alert.runModal()
 }
}
