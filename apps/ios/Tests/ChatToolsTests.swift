import Foundation
@main struct ChatToolsTests {
 static func main()throws {
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");exit(1)}}
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  let data=Data(#"{"id":"42f34f69-d8b5-47d1-bc2d-4503978a6018","status":"awaiting_approval","tool_requests":[{"id":"42f34f69-d8b5-47d1-bc2d-4503978a6019","connection_id":"synthetic","service":"Synthetic calendar","tool":"create_event","arguments":{"title":"Synthetic original","notify":false,"guests":[]},"status":"pending"}]}"#.utf8)
  let run=try decoder.decode(ServiceRun.self,from:data)
  check(run.toolRequests?.first?.arguments.pretty.contains("Synthetic original")==true,"Decode exact frozen tool arguments")
  check(run.toolRequests?.first?.needsApproval==true,"Only pending request shows consent")
  let body=try ChatToolWire.decision(approved:false)
  check(try JSONSerialization.jsonObject(with:body) as? [String:Bool]==["approved":false],"Decision sends no modified arguments or forged message")
  let edited="Exact reviewed wording.\n\n三次试验。"
  let note=try JSONSerialization.jsonObject(with:ChatToolWire.decision(approved:true,noteText:edited)) as? [String:Any]
  check(note?["confirmation"] as? [String:String]==["type":"note_create","text":edited],"Reviewed note preserves exact edited text")
  let cancelled=try JSONSerialization.jsonObject(with:ChatToolWire.decision(approved:false,noteText:edited)) as? [String:Any]
  check(cancelled?["confirmation"]==nil,"Cancellation sends no note content")
  check(try ChatToolWire.route(runID:run.id!,requestID:run.toolRequests![0].id).hasSuffix("/decision"),"Decision has a scoped run and request route")
  check((try? ChatToolWire.route(runID:"../another",requestID:"synthetic"))==nil,"Reject malformed run or request routes")
  let legacy=try decoder.decode(ServiceRun.self,from:Data(#"{"status":"not_requested"}"#.utf8))
  check(legacy.id==nil && legacy.toolRequests==nil,"Older services retain ordinary run decoding")
  let connection=try decoder.decode(MCPConnection.self,from:Data(#"{"id":"synthetic","name":"Docs","url":"https://docs.invalid/mcp","status":"connected","auth_type":"none","tools":[],"enabled":false,"auto_approved_tools":["read_docs"]}"#.utf8))
  check(!connection.isEnabled && connection.autoApprovedTools==["read_docs"],"Explicit enablement and named grants decode separately from tool metadata")
  let preset=try MCPConnectionWire.preset(id:"managed")
  check(try JSONSerialization.jsonObject(with:preset) as? [String:String]==["preset_id":"managed"],"Managed presets send no URL or credentials")
  print("\(checks) chat MCP wire checks, 0 failures")
 }
}
