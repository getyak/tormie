import SwiftUI
import UIKit

struct AgentConnectionsSheet:View {
 let store:WorkspaceStore
 var agentID="tormie"
 @Environment(\.dismiss) private var dismiss
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  NavigationStack {Group{if store.config?.capabilities.unifiedCapabilities==true{AccountConnectionsLibraryView(store:store)}else{AgentConnectionsView(store:store,agentID:agentID)}}.toolbar{ToolbarItem(placement:.confirmationAction){Button(language.text(.iosDone)){dismiss()}}}}
 }
}
struct AgentConnectionsView:View {
 let store:WorkspaceStore
 var agentID="tormie"
 var body:some View {
  if store.config?.capabilities.unifiedCapabilities==true{CapabilitySettingsView(store:store,agentID:agentID)}else{LegacyAgentConnectionsView(store:store,agentID:agentID)}
 }
}
struct AccountConnectionsLibraryView:View {
 let store:WorkspaceStore
 var body:some View{ConnectAppsView(store:store).id(store.connectionOwnerEpoch)}
}
struct LegacyAgentConnectionsView:View {
 let store:WorkspaceStore
 var agentID="tormie"
 var accountLibrary=false
 @State private var model=AgentConnectionsModel()
 @State private var adding=false
 @State private var selectedPreset:MCPConnectionPreset?
 @Environment(\.interfaceLanguage) private var language
 @Environment(\.openURL) private var openURL
 @Environment(\.scenePhase) private var phase
 var body:some View {
  List {
   Section {
    Text(accountLibrary ? language.text(.iosAppsLegacyAccountIntro):language.text(.iosAppsLegacyAgentIntro)).font(.subheadline).foregroundStyle(.secondary)
    Button(language.text(.iosAppsAddRemoteMcp),systemImage:"plus"){adding=true}.accessibilityIdentifier("mcp-add")
   }
   if !model.presets.isEmpty {
    Section(language.text(.iosAppsCommonServices)) {
     ForEach(model.presets){preset in
      VStack(alignment:.leading,spacing:8){
       HStack(spacing:12){ConnectAppMark(name:preset.name,presetID:preset.id);Text(preset.name).font(.headline)}
       Text(preset.description).font(.subheadline).foregroundStyle(.secondary)
       if preset.available{Button(language.text(.iosAppsConnectNamed).replacingOccurrences(of:"{name}",with:preset.name)){selectedPreset=preset}}
       else{Text(preset.reason ?? language.text(.iosAppsServiceUnavailable)).font(.footnote).foregroundStyle(.secondary)}
      }.padding(.vertical,4)
     }
    }
   }
   if model.loading && model.connections.isEmpty {Section{ProgressView(language.text(.iosAppsCheckingConnections))}}
   if let error=model.error {Section{Text(language.connectionErrorText(error)).font(.footnote).foregroundStyle(.secondary);Button(language.text(.iosAgentPickerRefresh)){Task{await model.reload()}}}}
   ForEach(model.connections){connection in
    Section {
     VStack(alignment:.leading,spacing:6){HStack(spacing:12){ConnectAppMark(name:connection.name,presetID:connection.presetId);Text(connection.name).font(.headline)};Text(connection.url).font(.caption).foregroundStyle(.secondary).textSelection(.enabled);Label(connection.isEnabled ? connection.localizedStatusLabel(language:language):language.text(.iosAppsDisabledInChat),systemImage:connection.isConnected ? "checkmark.circle":"exclamationmark.circle").font(.subheadline).foregroundStyle(connection.isConnected ? liveGreen:Color.secondary)}
     if connection.isConnected && !accountLibrary {
      if connection.tools.isEmpty{Text(language.text(.iosAppsNoToolsGrant)).font(.footnote).foregroundStyle(.secondary)}
      DisclosureGroup(language.text(.iosAppsAdvancedToolsPermissions)) {
       if connection.enabled != nil{NavigationLink(language.text(.iosAppsChatPermissions)){MCPConnectionPermissions(model:model,connection:connection)}}
       ForEach(connection.tools){tool in
        NavigationLink{MCPToolReview(model:model,connection:connection,tool:tool)}label:{VStack(alignment:.leading,spacing:4){Text(tool.name).font(.subheadline.weight(.medium));if let description=tool.description{Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(3)}}}.disabled(!connection.isEnabled)
       }
      }
     } else if connection.status != "disconnected" {
      Text(connection.status=="authorization_required" ? language.text(.iosAppsFinishAuthRefresh):language.text(.iosAppsAccessUnverified)).font(.footnote).foregroundStyle(.secondary)
     }
     HStack {
      if connection.status=="disconnected" {Button(language.text(.iosAppsAddNewConnection)){adding=true}}
      else {
       Button(connection.status=="authorization_required" ? language.text(.iosAppsAuthorize):language.text(.iosAppsReconnect)){Task{if let response=await model.retry(connection){authorize(response)}}}
       Spacer()
       Button(language.text(.iosAppsDisconnect),role:.destructive){Task{await model.disconnect(connection)}}
      }
     }
    }
   }
   if !model.loading && model.connections.isEmpty && model.error==nil {Section{Text(language.text(.iosAppsNoRemoteServices)).foregroundStyle(.secondary)}}
  }.navigationTitle(accountLibrary ? language.text(.iosAppsAccountConnections):language.text(.iosAppsRemoteServices)).navigationBarTitleDisplayMode(.inline).settingsDone()
   .disabled(model.busy)
   .refreshable{await model.reload()}
   .toolbar{ToolbarItem(placement:.primaryAction){Button(language.text(.iosAgentPickerRefresh),systemImage:"arrow.clockwise"){Task{await model.reload()}}.disabled(model.loading||model.busy)}}
   .sheet(isPresented:$adding){MCPConnectionForm(model:model,onAuthorization:authorize)}
   .sheet(item:$selectedPreset){preset in MCPPresetForm(model:model,preset:preset,onAuthorization:authorize)}
   .task(id:(store.identity?.storageKey ?? "")+":"+agentID){await model.activate(owner:store.identity,client:store.client,agentID:agentID,accountLibrary:accountLibrary)}
   .onChange(of:phase){_,next in if next == .active{Task{await model.reload()}}}
 }
 private func authorize(_ response:MCPConnectionResponse) {
  guard let base=model.client?.baseURL,let url=MCPConnectionWire.authorizationURL(response.authorizationUrl,service:base) else{return}
  openURL(url)
 }
}
struct MCPConnectionForm:View {
 @Bindable var model:AgentConnectionsModel
 var expectedOwner:String?=nil
 let onAuthorization:(MCPConnectionResponse)->Void
 @State private var name=""
 @State private var address=""
 @State private var authType="none"
 @State private var token=""
 @Environment(\.interfaceLanguage) private var language
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   Form {
    Section(language.text(.iosAppsServer)) {
     TextField(language.text(.agentName),text:$name).textContentType(.none).accessibilityIdentifier("mcp-name")
     TextField("https://server.example/mcp",text:$address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel(language.text(.iosAppsRemoteUrlLabel)).accessibilityIdentifier("mcp-url")
    }
    Section(language.text(.iosAppsAuthentication)) {
     Picker(language.text(.iosAppsMethod),selection:$authType){Text(language.text(.iosAppsAuthNone)).tag("none");Text(language.text(.iosAppsBearerToken)).tag("bearer");Text(language.text(.iosAppsOAuthBrowser)).tag("oauth")}
     if authType=="bearer"{SecureField(language.text(.iosAppsBearerToken),text:$token).textContentType(.none).textInputAutocapitalization(.never).autocorrectionDisabled().privacySensitive().accessibilityIdentifier("mcp-token")}
     Text(language.text(.iosAppsTokensNote)).font(.footnote).foregroundStyle(.secondary)
    }
    Section {
     Text(language.text(.iosAppsSharedServiceNote)).font(.footnote).foregroundStyle(.secondary)
     if let error=model.error{Text(language.connectionErrorText(error)).font(.footnote).foregroundStyle(.secondary)}
    }
   }.navigationTitle(language.text(.iosAppsMcpConnection)).navigationBarTitleDisplayMode(.inline)
    .toolbar {
     ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){token="";dismiss()}.disabled(model.busy)}
     ToolbarItem(placement:.confirmationAction){Button(model.busy ? language.text(.iosAppsConnecting):language.text(.iosAppsConnect)){
      let credential=token;token=""
      Task{guard expectedOwner==nil || model.boundOwnerKey==expectedOwner else{return};if let response=await model.add(name:name,url:address,authType:authType,token:credential){onAuthorization(response);dismiss()}}
     }.disabled(model.busy || name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || address.isEmpty || (authType=="bearer" && token.isEmpty)).accessibilityIdentifier("mcp-connect")}
    }
    .interactiveDismissDisabled(model.busy)
  }.onChange(of:authType){_,_ in token=""}.onDisappear{token=""}
 }
}
private struct MCPToolReview:View {
 @Bindable var model:AgentConnectionsModel
 let connection:MCPConnection
 let tool:MCPTool
 @State private var arguments="{}"
 @State private var result:MCPJSON?
 @State private var confirming=false
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  Form {
   Section(language.text(.iosAppsExternalTool)) {
    LabeledContent(language.text(.iosAppsServer),value:connection.name)
    Text(connection.url).font(.caption).foregroundStyle(.secondary)
    Text(tool.name).font(.headline)
    if let description=tool.description{Text(description).font(.subheadline).foregroundStyle(.secondary)}
    Text(language.text(.iosAppsToolDescriptionNote)).font(.footnote).foregroundStyle(.secondary)
    DisclosureGroup(language.text(.iosAppsInputSchema)){Text(tool.inputSchema.pretty).font(.caption.monospaced()).textSelection(.enabled)}
   }
   Section(language.text(.iosAppsArgumentsJson)) {
    MCPArgumentsEditor(text:$arguments,label:language.text(.iosAppsToolArguments)).frame(minHeight:140)
    Text(language.text(.iosAppsArgumentsNote)).font(.footnote).foregroundStyle(.secondary)
    Button(model.busy ? language.text(.iosAppsRunning):language.text(.iosAppsReviewAndRun)){confirming=true}.disabled(model.busy || (try? MCPConnectionWire.arguments(arguments))==nil)
   }
   if let error=model.error{Section{Text(language.connectionErrorText(error)).font(.footnote).foregroundStyle(.secondary)}}
   if let result {Section(language.text(.iosAppsToolResult)){Text(result.pretty).font(.body.monospaced()).textSelection(.enabled);Text(language.text(.iosAppsToolResultNote)).font(.footnote).foregroundStyle(.secondary)}}
  }.navigationTitle(language.text(.iosAppsReviewTool)).navigationBarTitleDisplayMode(.inline)
   .confirmationDialog(language.text(.iosAppsRunToolQuestion).replacingOccurrences(of:"{tool}",with:tool.name).replacingOccurrences(of:"{connection}",with:connection.name),isPresented:$confirming,titleVisibility:.visible){Button(language.text(.iosAppsRunTool)){Task{result=await model.call(connectionID:connection.id,tool:tool,arguments:arguments)}};Button(language.text(.iosCancel),role:.cancel){}}message:{Text(language.text(.iosAppsRunToolNote))}
 }
}

// JSON must retain literal quotes and dashes while typing on a real keyboard.
private struct MCPArgumentsEditor:UIViewRepresentable {
 @Binding var text:String
 var label="Tool arguments"
 func makeCoordinator()->Coordinator{Coordinator(self)}
 func makeUIView(context:Context)->UITextView {
  let view=UITextView()
  view.delegate=context.coordinator
  view.backgroundColor = .clear
  view.font=UIFontMetrics(forTextStyle:.body).scaledFont(for:UIFont.monospacedSystemFont(ofSize:17,weight:.regular))
  view.adjustsFontForContentSizeCategory=true
  view.smartQuotesType = .no;view.smartDashesType = .no
  view.autocorrectionType = .no;view.autocapitalizationType = .none
  view.keyboardType = .asciiCapable
  view.accessibilityLabel=label
  view.isScrollEnabled=true
  return view
 }
 func updateUIView(_ view:UITextView,context:Context){context.coordinator.parent=self;if view.text != text{view.text=text}}
 final class Coordinator:NSObject,UITextViewDelegate {
  var parent:MCPArgumentsEditor
  init(_ parent:MCPArgumentsEditor){self.parent=parent}
  func textViewDidChange(_ textView:UITextView){parent.text=textView.text}
 }
}

struct MCPPresetForm:View {
 @Bindable var model:AgentConnectionsModel
 var expectedOwner:String?=nil
 let preset:MCPConnectionPreset
 let onAuthorization:(MCPConnectionResponse)->Void
 @State private var token=""
 @Environment(\.interfaceLanguage) private var language
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   Form {
    Section{HStack(spacing:12){ConnectAppMark(name:preset.name,presetID:preset.id);Text(preset.name).font(.headline)};Text(preset.description).foregroundStyle(.secondary)}
    if preset.authType=="bearer"{Section(language.text(.iosAppsAuthentication)){SecureField(language.text(.iosAppsServiceAccessToken),text:$token).textInputAutocapitalization(.never).autocorrectionDisabled().privacySensitive()}}
    Section{Text(language.text(.iosAppsConnectPresetNote)).font(.footnote).foregroundStyle(.secondary)}
    if let error=model.error{Section{Text(language.connectionErrorText(error)).font(.footnote).foregroundStyle(.secondary)}}
   }.navigationTitle(language.text(.iosAppsConnectService)).navigationBarTitleDisplayMode(.inline)
    .toolbar{
     ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){token="";dismiss()}.disabled(model.busy)}
     ToolbarItem(placement:.confirmationAction){Button(model.busy ? language.text(.iosAppsConnecting):language.text(.iosAppsConnect)){
      let credential=token;token=""
      Task{guard expectedOwner==nil || model.boundOwnerKey==expectedOwner else{return};if let response=await model.add(preset:preset,token:credential){onAuthorization(response);dismiss()}}
     }.disabled(model.busy || (preset.authType=="bearer" && token.isEmpty))}
    }.interactiveDismissDisabled(model.busy)
  }.onDisappear{token=""}
 }
}
private struct MCPConnectionPermissions:View {
 @Bindable var model:AgentConnectionsModel
 let connection:MCPConnection
 @State private var enabled:Bool
 @State private var grants:Set<String>
 @State private var saved=false
 @Environment(\.interfaceLanguage) private var language
 init(model:AgentConnectionsModel,connection:MCPConnection){self.model=model;self.connection=connection;_enabled=State(initialValue:connection.isEnabled);_grants=State(initialValue:Set(connection.autoApprovedTools ?? []))}
 var body:some View {
  Form {
   Section{Toggle(language.text(.iosAppsEnableInChat),isOn:$enabled);Text(language.text(.iosAppsEnableInChatNote)).font(.footnote).foregroundStyle(.secondary)}
   Section(language.text(.iosAppsAllowWithoutAsking)) {
    Text(language.text(.iosAppsAllowWithoutAskingNote)).font(.footnote).foregroundStyle(.secondary)
    ForEach(connection.tools){tool in Toggle(tool.name,isOn:Binding(get:{grants.contains(tool.name)},set:{if $0{grants.insert(tool.name)}else{grants.remove(tool.name)};saved=false}))}
    Text(language.text(.iosAppsServiceDescriptionsNote)).font(.footnote).foregroundStyle(.secondary)
   }
   Section{Button(language.text(.iosAppsSavePermissions)){Task{saved=await model.policy(connection,enabled:enabled,tools:grants.sorted())}}.disabled(model.busy);if saved{Text(language.text(.iosAppsPermissionsSaved)).font(.footnote).foregroundStyle(.secondary)};if let error=model.error{Text(language.connectionErrorText(error)).font(.footnote).foregroundStyle(.secondary)}}
  }.navigationTitle(connection.name).navigationBarTitleDisplayMode(.inline)
 }
}
