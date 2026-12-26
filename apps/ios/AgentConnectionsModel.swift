import CryptoKit
import Foundation
import Observation

/// Remote grants and results are fetched per owner/agent and never cached on disk.
@MainActor @Observable final class AgentConnectionsModel {
 private(set) var connections:[MCPConnection]=[]
 private(set) var presets:[MCPConnectionPreset]=[]
 private(set) var loading=false
 private(set) var busy=false
 private(set) var hasConnectionSnapshot=false
 private(set) var presetsError:String?
 var error:String?
 private(set) var client:ServiceClient?
 private var owner:WorkspaceIdentity?
 private var agentID="tormie"
 private var accountLibrary=false
 @ObservationIgnored private var generation=UUID()
 @ObservationIgnored private var refreshID=UUID()
 @ObservationIgnored private var ownerIsCurrent:(@MainActor ()->Bool)?
 // Retain uncertain call identities across manager navigation, in memory only.
 @ObservationIgnored private static var pendingCalls:[String:String]=[:]
 var boundOwnerKey:String?{activeOwner ? owner?.storageKey:nil}
 func isBound(owner:WorkspaceIdentity?)->Bool{owner != nil && self.owner==owner && client != nil && activeOwner}
 private var activeOwner:Bool{owner != nil && (ownerIsCurrent?() ?? true)}
 func activate(owner:WorkspaceIdentity?,client:ServiceClient?,agentID:String,accountLibrary:Bool=false,ownerIsCurrent:(@MainActor ()->Bool)?=nil)async {
  deactivate();self.owner=owner;self.client=client;self.agentID=agentID;self.accountLibrary=accountLibrary;self.ownerIsCurrent=ownerIsCurrent
  await reload()
 }
 func deactivate(){generation=UUID();refreshID=UUID();client=nil;owner=nil;ownerIsCurrent=nil;connections=[];presets=[];error=nil;presetsError=nil;hasConnectionSnapshot=false;busy=false;loading=false}
 private func current(_ stamp:UUID)->Bool{generation==stamp && activeOwner && !Task.isCancelled}
 private func retireRefresh(){refreshID=UUID();loading=false}
 // Poll the account snapshot only. Fetching the app directory again on
 // every check causes unrelated loading indicators and delays the result.
 func refreshPendingConnections()async {
  guard let client,activeOwner,!loading,!busy else{return}
  let stamp=generation,requestID=refreshID
  do{
   let items=try await (accountLibrary ? client.libraryConnections():client.connections(agentID:agentID))
   guard current(stamp),refreshID==requestID,!busy else{return}
   connections=items
   hasConnectionSnapshot=true
  }catch{
   // A temporary network failure leaves the pending snapshot intact.
   // The active view schedules the next check or refreshes on foreground.
  }
 }
 func reload()async {
  guard let client,activeOwner else{return}
  let stamp=generation,id=agentID,requestID=UUID();refreshID=requestID;loading=true
  // Cancellation retires presentation work too; it must not leave a spinner.
  defer{if generation==stamp && refreshID==requestID{loading=false}}
  async let next=try? (accountLibrary ? client.libraryConnections():client.connections(agentID:id))
  async let choices=try? (accountLibrary ? client.accountConnectionPresets():client.connectionPresets(agentID:id))
  let (items,available)=await (next,choices)
  guard current(stamp),refreshID==requestID else{return}
  if let items{connections=items;hasConnectionSnapshot=true;error=nil}
  else{error="Connections couldn’t be refreshed. Check the service and try again."}
  if let available{presets=available;presetsError=nil}
  else{presetsError="The app directory couldn’t be refreshed. Try again."}
 }
 func add(name:String,url:String,authType:String,token:String)async->MCPConnectionResponse? {
  guard !busy,let client,activeOwner else{return nil}
  let stamp=generation,id=agentID;retireRefresh();busy=true;error=nil
  defer{if generation==stamp{retireRefresh();busy=false}}
  do {
   let body=try MCPConnectionWire.create(name:name,url:url,authType:authType,token:token)
   let response=try await (accountLibrary ? client.createLibraryConnection(body:body,key:UUID().uuidString):client.createConnection(agentID:id,body:body,key:UUID().uuidString))
   guard current(stamp)else{return nil}
   replace(response.connection);return response
  }catch{if current(stamp){self.error="The connection wasn’t completed. Check the HTTPS URL and authentication, then try again."};return nil}
 }
 func add(preset:MCPConnectionPreset,token:String="")async->MCPConnectionResponse? {
  guard !busy,let client,activeOwner,preset.available else{return nil}
  let stamp=generation,id=agentID;retireRefresh();busy=true;error=nil
  defer{if generation==stamp{retireRefresh();busy=false}}
  do {
   let body=try MCPConnectionWire.preset(id:preset.id,authType:preset.authType,token:token)
   let response=try await (accountLibrary ? client.createLibraryConnection(body:body,key:UUID().uuidString):client.createConnection(agentID:id,body:body,key:UUID().uuidString))
   guard current(stamp)else{return nil};replace(response.connection);return response
  }catch{if current(stamp){self.error="The service wasn’t connected. Check its availability and authentication, then try again."};return nil}
 }
 func policy(_ connection:MCPConnection,enabled:Bool,tools:[String])async->Bool {
  guard !busy,let client,activeOwner,connections.contains(where:{$0.id==connection.id}) else{return false}
  let stamp=generation,id=agentID;retireRefresh();busy=true;error=nil
  defer{if generation==stamp{retireRefresh();busy=false}}
  do{let response=try await client.connectionPolicy(agentID:id,id:connection.id,enabled:enabled,tools:tools);guard current(stamp)else{return false};replace(response);return true}
  catch{if current(stamp){self.error="Permissions weren’t confirmed. Refresh to check their current state."};return false}
 }
 func retry(_ connection:MCPConnection)async->MCPConnectionResponse? {
  guard !busy,let client,activeOwner,connections.contains(where:{$0.id==connection.id}) else{return nil}
  let stamp=generation,id=agentID;retireRefresh();busy=true;error=nil
  defer{if generation==stamp{retireRefresh();busy=false}}
  do{let response=try await (accountLibrary ? client.retryLibraryConnection(id:connection.id):client.retryConnection(agentID:id,id:connection.id));guard current(stamp)else{return nil};replace(response.connection);return response}
  catch{if current(stamp){self.error="The server couldn’t be connected. You can retry or disconnect it."};return nil}
 }
 func disconnect(_ connection:MCPConnection)async {
  guard !busy,let client,activeOwner,connections.contains(where:{$0.id==connection.id}) else{return}
  let stamp=generation,id=agentID;retireRefresh();busy=true;error=nil
  defer{if generation==stamp{retireRefresh();busy=false}}
  do{if accountLibrary{try await client.disconnectLibraryConnection(id:connection.id)}else{try await client.disconnectConnection(agentID:id,id:connection.id)};guard current(stamp)else{return};await reload()}
  catch{if current(stamp){self.error="Disconnection wasn’t confirmed. Refresh and try again."}}
 }
 func call(connectionID:String,tool:MCPTool,arguments:String)async->MCPJSON? {
  guard !busy,let client,activeOwner,let connection=connections.first(where:{$0.id==connectionID}),connection.isConnected,connection.isEnabled,connection.tools.contains(where:{$0.name==tool.name}) else{return nil}
  let stamp=generation,id=agentID;retireRefresh();busy=true;error=nil
  defer{if generation==stamp{retireRefresh();busy=false}}
  do {
   let body=try MCPConnectionWire.arguments(arguments)
   guard let owner else{return nil}
   let digest=SHA256.hash(data:Data(tool.name.utf8)+body).map{String(format:"%02x",$0)}.joined()
   let operation=owner.storageKey+":"+id+":"+connectionID+":"+digest
   let key=Self.pendingCalls[operation] ?? UUID().uuidString
   Self.pendingCalls[operation]=key
   let result=try await client.callConnection(agentID:id,id:connectionID,tool:tool.name,arguments:body,key:key)
   guard current(stamp)else{return nil}
   Self.pendingCalls.removeValue(forKey:operation)
   return result
  }
  catch{if current(stamp){self.error="The tool result is unconfirmed. Check the external service before making a different call. Retrying these same arguments will not submit the action twice."};return nil}
 }
 private func replace(_ item:MCPConnection){connections.removeAll{$0.id==item.id};connections.append(item)}
}
