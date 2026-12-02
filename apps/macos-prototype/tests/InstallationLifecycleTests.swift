import Foundation

@main struct InstallationTests {
 static func main() throws {
  let home=URL(fileURLWithPath:"/Users/fixture")
  let installed=URL(fileURLWithPath:"/Users/fixture/Applications/Tormie.app")
  precondition(InstallationPolicy.isInstalled(installed,home:home))
  precondition(InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Applications/Tormie.app"),home:home))
  precondition(!InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Users/fixture/Applications/Tormie Preview.app"),home:home))
  precondition(!InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Volumes/Tormie/Tormie.app"),home:home))
  precondition(!InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Applications/Other/Tormie.app"),home:home))
  let system=URL(fileURLWithPath:"/Applications"),systemApp=system.appendingPathComponent("Tormie.app")
  precondition(InstallationPolicy.destination(home:home,system:system,exists:{$0==installed},systemWritable:true)==installed)
  precondition(InstallationPolicy.destination(home:home,system:system,exists:{_ in true},systemWritable:false)==installed)
  precondition(InstallationPolicy.destination(home:home,system:system,exists:{$0==systemApp},systemWritable:true)==systemApp)
  precondition(InstallationPolicy.destination(home:home,system:system,exists:{_ in false},systemWritable:false)==installed)
  precondition(!InstallationPolicy.canReplace(identifier:"com.other.app",currentTeam:"A",incomingTeam:"A",oldVersion:"1",newVersion:"2"))
  precondition(!InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:"A",incomingTeam:"B",oldVersion:"1",newVersion:"2"))
  precondition(!InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:"A",incomingTeam:"A",oldVersion:"3",newVersion:"2"))
  precondition(InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:"A",incomingTeam:"A",oldVersion:"1",newVersion:"2"))
  precondition(!InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:nil,incomingTeam:"A",oldVersion:"1",newVersion:"2"))
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("tormie-install-test-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
  let source=root.appendingPathComponent("source.app"),dest=root.appendingPathComponent("installed.app")
  try FileManager.default.createDirectory(at:source,withIntermediateDirectories:true)
  try Data("new".utf8).write(to:source.appendingPathComponent("version"))
  do{_ = try InstallationTransaction.stage(source:source,destination:dest,validate:{_ in true},canCommit:{true},afterStaging:{try FileManager.default.createDirectory(at:dest,withIntermediateDirectories:true)});preconditionFailure("An appearing destination must abort") }catch{}
  try FileManager.default.removeItem(at:dest)
  do{_ = try InstallationTransaction.stage(source:source,destination:dest,validate:{_ in true},canCommit:{false});preconditionFailure("A starting app must abort") }catch{}
  precondition(!FileManager.default.fileExists(atPath:dest.path))
  let txn=try InstallationTransaction.stage(source:source,destination:dest,validate:{_ in true},canCommit:{true})
  let installedBytes=try Data(contentsOf:dest.appendingPathComponent("version"));precondition(String(data:installedBytes,encoding:.utf8)=="new")
  precondition(txn.rollback());precondition(!FileManager.default.fileExists(atPath:dest.path))
  try FileManager.default.createDirectory(at:dest,withIntermediateDirectories:true)
  try Data("old".utf8).write(to:dest.appendingPathComponent("version"))
  let withBackup=try InstallationTransaction.stage(source:source,destination:dest,validate:{_ in true},canCommit:{true})
  precondition(withBackup.rollback())
  let restoredBytes=try Data(contentsOf:dest.appendingPathComponent("version"))
  precondition(restoredBytes==Data("old".utf8))
  let lostBackup=try InstallationTransaction.stage(source:source,destination:dest,validate:{_ in true},canCommit:{true})
  try FileManager.default.removeItem(at:lostBackup.backup)
  precondition(!lostBackup.rollback())
  let retainedBytes=try Data(contentsOf:dest.appendingPathComponent("version"))
  precondition(retainedBytes==Data("new".utf8))
  precondition(InstallationPolicy.isHandoffProcess(pid:42,expectedPID:42,sourceInstalled:false,sourceTeam:"A",incomingTeam:"A"))
  precondition(!InstallationPolicy.isHandoffProcess(pid:42,expectedPID:42,sourceInstalled:true,sourceTeam:"A",incomingTeam:"A"))
  precondition(!InstallationPolicy.isHandoffProcess(pid:42,expectedPID:43,sourceInstalled:false,sourceTeam:"A",incomingTeam:"A"))
  let legacy=InstallationLifecycle.filteredRuntimeSettings(["data":"/synthetic/custom-desk","service":"https://synthetic.invalid","piModelKey":"synthetic:model","node":"/external/node","secret":"no"])
  precondition(legacy.count==3 && legacy["data"]=="/synthetic/custom-desk" && legacy["node"]==nil)
  let legacyApp=root.appendingPathComponent("Legacy.app"),resources=legacyApp.appendingPathComponent("Contents/Resources")
  try FileManager.default.createDirectory(at:resources,withIntermediateDirectories:true)
  let info:[String:Any]=["CFBundleIdentifier":InstallationPolicy.bundleID,"CFBundleExecutable":"TormiePiPrototype","CFBundlePackageType":"APPL"]
  try PropertyListSerialization.data(fromPropertyList:info,format:.xml,options:0).write(to:legacyApp.appendingPathComponent("Contents/Info.plist"))
  try JSONSerialization.data(withJSONObject:["data":"/synthetic/custom-desk","service":"https://synthetic.invalid","piModelKey":"synthetic:model"]).write(to:resources.appendingPathComponent("runtime.json"))
  let suite="test.tormie.installation."+UUID().uuidString
  let prefs=UserDefaults(suiteName:suite)!
  defer{prefs.removePersistentDomain(forName:suite)}
  InstallationLifecycle.preserveRuntimeSettings(legacyApp,in:prefs);try FileManager.default.removeItem(at:legacyApp)
  precondition(InstallationLifecycle.preservedRuntimeSettings(in:prefs)["data"]=="/synthetic/custom-desk")
  precondition(InstallationLifecycle.preservedRuntimeSettings(in:prefs)["piModelKey"]=="synthetic:model")
  print("Installation policies, migration, handoff and commit races passed")
 }
}
