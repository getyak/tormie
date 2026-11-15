import Foundation

@main struct ConnectURLTests {
 static func main()throws {
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");exit(1)}}
  check((try? MCPConnectionWire.create(name:"Synthetic service",url:"https://synthetic.invalid/mcp?token=synthetic",authType:"none",token:""))==nil,"Custom connector URLs cannot carry query credentials")
  check((try? MCPConnectionWire.create(name:"Synthetic service",url:"https://synthetic.invalid/mcp#secret",authType:"none",token:""))==nil,"Custom connector URLs cannot carry fragments")
  check((try? MCPConnectionWire.create(name:"Synthetic service",url:"https://user:synthetic@synthetic.invalid/mcp",authType:"none",token:""))==nil,"Custom connector URLs cannot carry user information")
  check((try? MCPConnectionWire.create(name:"Synthetic service",url:"https://synthetic.invalid/mcp",authType:"oauth",token:"")) != nil,"A clean HTTPS OAuth connector can be submitted")
  print("\(checks) custom connector URL checks, 0 failures")
 }
}
