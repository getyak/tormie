import Foundation

@main struct InstallationTests {
 static func main() throws {
  let home=URL(fileURLWithPath:"/Users/fixture")
  let installed=URL(fileURLWithPath:"/Users/fixture/Applications/Tormie.app")
  precondition(InstallationPolicy.isInstalled(installed,home:home))
  precondition(InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Applications/Tormie.app"),home:home))
  precondition(!InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Volumes/Tormie/Tormie.app"),home:home))
  precondition(!InstallationPolicy.isInstalled(URL(fileURLWithPath:"/Applications/Other/Tormie.app"),home:home))
  precondition(!InstallationPolicy.canReplace(identifier:"com.other.app",currentTeam:"A",incomingTeam:"A",oldVersion:"1",newVersion:"2"))
  precondition(!InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:"A",incomingTeam:"B",oldVersion:"1",newVersion:"2"))
  precondition(!InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:"A",incomingTeam:"A",oldVersion:"3",newVersion:"2"))
  precondition(InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:"A",incomingTeam:"A",oldVersion:"1",newVersion:"2"))
  precondition(!InstallationPolicy.canReplace(identifier:InstallationPolicy.bundleID,currentTeam:nil,incomingTeam:"A",oldVersion:"1",newVersion:"2"))
  print("Installation policy: 9 passed")
 }
}
