import Foundation
import Observation

@MainActor @Observable final class AgentSpaceModel {
 var document=AgentSpaceDocument.empty
 var baseline=AgentSpaceDocument.empty
 var incoming:AgentSpaceDocument?
 var runtime:AgentSpaceRuntime?
 var agents:[AgentIdentity]=[]
 var tasks:[AgentSpaceTask]=[]
 var agentID="tormie"
 var loading=false
 var busy=false
 var serviceAvailable=false
 var hasLocalCopy=false
 var error:String?
 private(set) var client:ServiceClient?
 private(set) var owner:WorkspaceIdentity?
 @ObservationIgnored private static let sharedDisk=AgentSpaceDisk()
 @ObservationIgnored private let disk:any AgentSpacePersistence
 @ObservationIgnored private var generation=UUID()
 @ObservationIgnored private var active=false
 @ObservationIgnored private var lease:UUID?
 @ObservationIgnored private var revision=0
 var dirty:Bool {document != baseline}
 init(disk:(any AgentSpacePersistence)?=nil){self.disk=disk ?? Self.sharedDisk}
 func activate(owner:WorkspaceIdentity?,client:ServiceClient?,agentID:String="tormie")async {
  generation=UUID();active=owner != nil && client != nil;let stamp=generation
  self.owner=owner;self.client=client;self.agentID=agentID
  document = .empty;baseline = .empty;incoming=nil;runtime=nil;agents=[];tasks=[];error=nil;hasLocalCopy=false;serviceAvailable=false;revision=0;busy=false;loading=true
  guard active,let owner else{loading=false;return}
  lease=await disk.begin(owner:owner,agentID:agentID)
  guard current(stamp)else{return}
  do {
   if let saved=try await disk.load(owner:owner,agentID:agentID),current(stamp){document=saved.draft;baseline=saved.baseline;hasLocalCopy=true}
  }catch{if current(stamp){self.error="The local space draft couldn’t be opened. Its file has not been removed."}}
  guard current(stamp)else{return}
  await reload()
 }
 func deactivate(){active=false;generation=UUID();client=nil;owner=nil;document = .empty;baseline = .empty;incoming=nil;runtime=nil;agents=[];tasks=[];busy=false;loading=false;error=nil;hasLocalCopy=false;serviceAvailable=false}
 private func current(_ stamp:UUID)->Bool {active && generation==stamp && !Task.isCancelled}
 private func keepDraft()async {
  guard let owner,let lease else{return}
  revision+=1;let number=revision,stamp=generation,id=agentID,draft=document,saved=baseline
  do {
   try await disk.save(owner:owner,draft:draft,baseline:saved,revision:number,agentID:id,session:lease)
   if current(stamp){hasLocalCopy=true}
  }catch{if current(stamp){self.error="This draft couldn’t be kept on this device. Keep the editor open and try again."}}
 }
 func reload()async {
  guard let client,owner != nil else{return}
  let stamp=generation,id=agentID
  loading=true
  defer{if current(stamp){loading=false}}
  do {
   async let spaceRequest=client.agentSpace(agentID:id)
   async let agentsRequest=client.agents()
   async let tasksRequest=client.agentTasks(agentID:id)
   let (response,list,taskList)=try await(spaceRequest,agentsRequest,tasksRequest)
   guard current(stamp)else{return}
   if dirty && response.space.version != baseline.version {incoming=response.space}
   else if !dirty {document=response.space;baseline=response.space;incoming=nil}
   runtime=response.runtime;agents=list;tasks=taskList;serviceAvailable=true;error=nil
   await keepDraft()
  }catch {
   if current(stamp){serviceAvailable=false;self.error="The agent space couldn’t be reached. Your local edits stay here. Check the service or try again."}
  }
 }
 func commit(_ value:AgentSpaceDocument)async->Bool {
  guard active,!busy,let client,owner != nil else{return false}
  let stamp=generation,id=agentID
  busy=true;document=value;error=nil
  await keepDraft()
  guard current(stamp)else{return false}
  return await push(value,client:client,id:id,stamp:stamp)
 }
 func save()async->Bool {
  guard active,!busy,let client,owner != nil else{return false}
  let stamp=generation,id=agentID,value=document
  busy=true;error=nil
  return await push(value,client:client,id:id,stamp:stamp)
 }
 private func push(_ value:AgentSpaceDocument,client:ServiceClient,id:String,stamp:UUID)async->Bool {
  defer{if generation==stamp{busy=false}}
  guard current(stamp)else{return false}
  do {
   let response=try await client.saveAgentSpace(value,agentID:id)
   guard current(stamp)else{return false}
   document=response.space;baseline=response.space;incoming=nil;serviceAvailable=true
   agents=agents.map{$0.id==id ? AgentIdentity(id:id,name:response.space.profile.name):$0}
   await keepDraft();return current(stamp)
  }catch {
   guard current(stamp)else{return false}
   self.error=error.localizedDescription
   if let latest=try? await client.agentSpace(agentID:id),current(stamp),latest.space.version != baseline.version {incoming=latest.space}
   await keepDraft();return false
  }
 }
 func useLatest()async {guard let incoming else{return};document=incoming;baseline=incoming;self.incoming=nil;error=nil;await keepDraft()}
 func rebaseDraft()async {guard let incoming else{return};baseline=incoming;document.version=incoming.version;document.updatedAt=incoming.updatedAt;self.incoming=nil;error=nil;await keepDraft()}
 func createAgent(name:String,id:String)async->String? {
  guard active,!busy,let client else{return nil}
  let stamp=generation;busy=true;defer{if current(stamp){busy=false}}
  do {let value=try await client.createAgent(name:name,id:id);guard current(stamp)else{return nil};agents.append(value);return value.id}
  catch{if current(stamp){self.error=error.localizedDescription};return nil}
 }
 func saveTask(_ value:AgentTaskDraft)async->Bool {
  guard active,!busy,let client,value.agentID==agentID else{return false}
  let stamp=generation;busy=true;defer{if current(stamp){busy=false}}
  do {
   let saved=try await client.saveAgentTask(value)
   guard current(stamp)else{return false}
   tasks.removeAll{$0.id==saved.id};tasks.insert(saved,at:0);error=nil;return true
  }catch{if current(stamp){self.error=error.localizedDescription};return false}
 }
 func history(_ id:String)async->[AgentTaskOccurrence] {
  guard active,let client else{return []};let stamp=generation,agent=agentID
  do {let rows=try await client.agentTaskHistory(id,agentID:agent);return current(stamp) ? rows:[]}
  catch{if current(stamp){self.error=error.localizedDescription};return []}
 }
 func runTask(_ id:String,key:String)async->Bool {
  guard active,!busy,let client else{return false};let stamp=generation,agent=agentID
  busy=true;defer{if current(stamp){busy=false}}
  do{_=try await client.runAgentTask(id,key:key,agentID:agent);guard current(stamp)else{return false};await reload();return current(stamp)}
  catch{if current(stamp){self.error=error.localizedDescription};return false}
 }
 func cancelRun(_ id:String)async {
  guard active,let client else{return};let stamp=generation
  do{try await client.cancelAgentTaskRun(id);if current(stamp){await reload()}}
  catch{if current(stamp){self.error=error.localizedDescription}}
 }
}
