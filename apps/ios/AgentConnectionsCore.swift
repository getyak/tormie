import Foundation

struct MCPTool:Decodable,Identifiable,Equatable,Sendable {
 var name:String
 var description:String?
 var inputSchema:MCPJSON
 var id:String{name}
}
struct MCPConnection:Decodable,Identifiable,Equatable,Sendable {
 struct Grant:Decodable,Equatable,Sendable {
  var agentId:String
  var enabled:Bool
  var tools:[String]
  var autoApprovedTools:[String]?
 }
 var grants:[Grant]?=nil
 var accessCaption:String? {
  guard isConnected,let grants else{return nil}
  if !grants.contains(where:{$0.enabled && !$0.tools.isEmpty}){return "No Agent access"}
  guard let main=grants.first(where:{$0.agentId=="tormie" && $0.enabled && !$0.tools.isEmpty}) else{return nil}
  let count=main.autoApprovedTools?.count ?? 0
  return count>0 ? "Tormie · \(count) of \(main.tools.count) tools can run without asking":"Tormie · Approval required"
 }
 struct Account:Decodable,Equatable,Sendable{var email:String?}
 var id:String
 var name:String
 var url:String
 var status:String
 var authType:String
 var presetId:String?=nil
 var enabled:Bool?
 var autoApprovedTools:[String]?
 var isEnabled:Bool{enabled != false}
 var tools:[MCPTool]
 var account:Account?=nil
 var updatedAt:String?
 var error:MCPJSON?
 var retrying:Bool?=nil
 var isConnected:Bool{status=="connected"}
 var statusLabel:String {
  switch status{case "connected":"Connected";case "connecting":"Connecting";case "authorization_required":"Authorization needed";case "disconnected":"Disconnected";default:"Unavailable"}
 }
}
struct MCPConnectionResponse:Decodable,Sendable{var connection:MCPConnection;var authorizationUrl:String?}
private struct MCPConnectionList:Decodable,Sendable{var connections:[MCPConnection]}
private struct MCPToolResult:Decodable,Sendable{var result:MCPJSON}
struct MCPConnectionPreset:Decodable,Identifiable,Equatable,Sendable {
 var id:String
 var name:String
 var description:String
 var url:String?
 var authType:String
 var available:Bool
 var reason:String?
 var category:String?
 var icon:String?
 var mark:String?
 var flow:String?
 var recommended:Bool?
 var accessSummary:String?
}
private struct MCPConnectionPresets:Decodable,Sendable{var presets:[MCPConnectionPreset]}
enum MCPConnectionWire {
 static func preset(id:String,authType:String?=nil,token:String="")throws->Data {
  var body:[String:Any]=["preset_id":id]
  if authType=="bearer"{guard !token.isEmpty else{throw WorkspaceError.server("Enter the service access token.")};body["auth"]=["type":"bearer","token":token]}
  return try JSONSerialization.data(withJSONObject:body,options:[.sortedKeys])
 }

 static func create(name:String,url:String,authType:String,token:String)throws->Data {
  guard ["none","bearer","oauth"].contains(authType),let target=URLComponents(string:url),target.scheme=="https",target.host != nil,target.user==nil,target.password==nil,target.fragment==nil,target.query==nil,
   !name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{throw WorkspaceError.server("Enter a name and a remote HTTPS server URL without credentials.")}
  var auth:[String:String]=["type":authType]
  if authType=="bearer"{guard !token.isEmpty else{throw WorkspaceError.server("Enter the bearer token in this secure field.")};auth["token"]=token}
  return try JSONSerialization.data(withJSONObject:["name":name,"url":url,"auth":auth],options:[.sortedKeys])
 }
 static func arguments(_ text:String)throws->Data {
  guard text.utf8.count<=32_000,let object=try JSONSerialization.jsonObject(with:Data(text.utf8)) as? [String:Any] else{throw WorkspaceError.server("Enter a JSON object of up to 32 KB.")}
  return try JSONSerialization.data(withJSONObject:object,options:[.sortedKeys])
 }
 static func authorizationURL(_ text:String?,service:URL)->URL? {
  guard let text,let url=URL(string:text),url.scheme==service.scheme,url.host==service.host,url.port==service.port,url.user==nil,url.password==nil,url.path=="/api/v1/connections/oauth/start" else{return nil}
  return url
 }
 static func route(_ agentID:String,_ suffix:String="")throws->String {
  let allowed=CharacterSet(charactersIn:"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
  guard !agentID.isEmpty,agentID.unicodeScalars.allSatisfy({allowed.contains($0)}) else{throw WorkspaceError.invalidResponse}
  return "agents/"+agentID+"/connections"+suffix
 }
}
extension ServiceClient {
 func connectionPresets(agentID:String)async throws->[MCPConnectionPreset]{let value:MCPConnectionPresets=try await request("agents/"+agentID+"/connection-presets");return value.presets}
 func accountConnectionPresets()async throws->[MCPConnectionPreset]{
  do{let value:MCPConnectionPresets=try await request("connection-catalog");return value.presets}
  catch let error as ServiceRequestError where error.status==404{return try await connectionPresets(agentID:"tormie")}
 }
 func connectionPolicy(agentID:String,id:String,enabled:Bool,tools:[String])async throws->MCPConnection {
  let body=try JSONSerialization.data(withJSONObject:["enabled":enabled,"auto_approved_tools":tools])
  let value:MCPConnectionResponse=try await request(MCPConnectionWire.route(agentID,"/"+id+"/policy"),method:"PUT",body:body,idempotency:UUID().uuidString)
  return value.connection
 }

 func connections(agentID:String)async throws->[MCPConnection]{let value:MCPConnectionList=try await request(MCPConnectionWire.route(agentID));return value.connections}
 func createConnection(agentID:String,body:Data,key:String)async throws->MCPConnectionResponse{try await request(MCPConnectionWire.route(agentID),method:"POST",body:body,idempotency:key)}
 func retryConnection(agentID:String,id:String)async throws->MCPConnectionResponse{try await request(MCPConnectionWire.route(agentID,"/"+id+"/connect"),method:"POST",body:Data("{}".utf8),idempotency:UUID().uuidString)}
 func disconnectConnection(agentID:String,id:String)async throws{let _:EmptyResponse=try await request(MCPConnectionWire.route(agentID,"/"+id),method:"DELETE")}
 func callConnection(agentID:String,id:String,tool:String,arguments:Data,key:String)async throws->MCPJSON {
  let args=try JSONSerialization.jsonObject(with:arguments)
  let body=try JSONSerialization.data(withJSONObject:["name":tool,"arguments":args,"approved":true])
  let value:MCPToolResult=try await request(MCPConnectionWire.route(agentID,"/"+id+"/call"),method:"POST",body:body,idempotency:key)
  return value.result
 }
}

extension ServiceClient {
 func libraryConnections()async throws->[MCPConnection]{struct List:Decodable,Sendable{var connections:[MCPConnection]};let value:List=try await request("connections");return value.connections}
 func createLibraryConnection(body:Data,key:String)async throws->MCPConnectionResponse{try await request("connections",method:"POST",body:body,idempotency:key)}
 func retryLibraryConnection(id:String)async throws->MCPConnectionResponse{try await request("connections/"+id+"/connect",method:"POST",body:Data("{}".utf8),idempotency:UUID().uuidString)}
 func disconnectLibraryConnection(id:String)async throws{let _:MCPConnectionResponse=try await request("connections/"+id,method:"DELETE")}
}
