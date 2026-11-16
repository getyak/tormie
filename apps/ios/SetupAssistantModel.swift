import Foundation
import Observation

/// Temporary configuration conversation. Nothing here is a saved message or a
/// capability grant. Every await is fenced by the account activation and Agent.
@MainActor @Observable final class SetupAssistantModel {
 private(set) var context:SetupAssistantContext?
 private(set) var active=false
 var goal=""
 private(set) var submittedGoal:String?
 private(set) var proposal:SetupProposal?
 private(set) var busy=false
 var error:String?
 @ObservationIgnored private var generation=UUID()
 @ObservationIgnored private var requestTask:Task<Void,Never>?
 func start(context:SetupAssistantContext){retire();self.context=context;active=true}
 func retire(){requestTask?.cancel();requestTask=nil;generation=UUID();context=nil;active=false;goal="";submittedGoal=nil;proposal=nil;busy=false;error=nil}
 func isCurrent(_ context:SetupAssistantContext?)->Bool{active && context != nil && self.context==context}
 func submit(client:ServiceClient?,supported:Bool,aiEnabled:Bool,consented:Bool,isCurrent:@escaping @MainActor ()->Bool) {
  guard active,!busy,let context else{return}
  error=nil;proposal=nil
  guard supported else{error="This service doesn’t support setup suggestions yet. Choose apps and Agent access manually.";return}
  guard aiEnabled else{error="AI setup isn’t available on this service. You can still choose apps and Agent access manually.";return}
  guard consented else{error="Allow AI processing in Privacy settings before asking for a setup suggestion.";return}
  guard let client else{error="Connect to your account before requesting a setup suggestion.";return}
  let text=goal.trimmingCharacters(in:.whitespacesAndNewlines)
  guard !text.isEmpty,text.utf8.count<=4000 else{error="Keep this setup request a little shorter.";return}
  submittedGoal=text;busy=true;let stamp=generation
  requestTask=Task{[weak self] in
   do {
    async let available=client.capabilityLibrary(),availablePresets=client.connectionPresets(agentID:context.agentID)
    let (catalog,presets)=try await(available,availablePresets)
    guard let self,self.generation==stamp,self.isCurrent(context),isCurrent(),!Task.isCancelled else{return}
    let suggestion=try await client.setupSuggestion(goal:text,agentID:context.agentID)
    let latest=try await client.capabilityLibrary()
    let latestPresets=try await client.connectionPresets(agentID:context.agentID)
    guard self.generation==stamp,self.isCurrent(context),isCurrent(),!Task.isCancelled else{return}
    guard catalog==latest,presets==latestPresets else{throw SetupSuggestionMerge.invalid()}
    try SetupSuggestionMerge.validate(suggestion,catalog:catalog,presets:presets)
    self.proposal=SetupProposal(context:context,suggestion:suggestion,catalog:catalog,presets:presets);self.busy=false
    if self.goal.trimmingCharacters(in:.whitespacesAndNewlines)==text{self.goal=""}
   }catch {
    guard let self,self.generation==stamp,self.isCurrent(context),isCurrent(),!Task.isCancelled else{return}
    self.busy=false
    if let error=error as? ServiceRequestError{self.error=error.message}
    else if let error=error as? WorkspaceError{self.error=error.localizedDescription}
    else{self.error="The setup suggestion couldn’t be completed. Try again or choose apps manually."}
   }
  }
 }
}
