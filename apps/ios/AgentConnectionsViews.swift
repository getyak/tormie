import SwiftUI
import UIKit

struct AgentConnectionsSheet:View {
 let store:WorkspaceStore
 var agentID="tormie"
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {Group{if store.config?.capabilities.unifiedCapabilities==true{AccountConnectionsLibraryView(store:store)}else{AgentConnectionsView(store:store,agentID:agentID)}}.toolbar{ToolbarItem(placement:.confirmationAction){Button("Done"){dismiss()}}}}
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
 @Environment(\.openURL) private var openURL
 @Environment(\.scenePhase) private var phase
 var body:some View {
  List {
   Section {
    Text(accountLibrary ? "Connect once to your account, then choose exact tools in Connections & Skills. Connecting discovers tools; it does not enable Agent access or run tools.":"Connect a remote service to this agent. Connecting discovers tools; it does not read your history or run them.").font(.subheadline).foregroundStyle(.secondary)
    Button("Add remote MCP server",systemImage:"plus"){adding=true}.accessibilityIdentifier("mcp-add")
   }
   if !model.presets.isEmpty {
    Section("Common services") {
     ForEach(model.presets){preset in
      VStack(alignment:.leading,spacing:8){
       HStack(spacing:12){ConnectAppMark(name:preset.name,presetID:preset.id);Text(preset.name).font(.headline)}
       Text(preset.description).font(.subheadline).foregroundStyle(.secondary)
       if preset.available{Button("Connect \(preset.name)"){selectedPreset=preset}}
       else{Text(preset.reason ?? "This service is not available yet.").font(.footnote).foregroundStyle(.secondary)}
      }.padding(.vertical,4)
     }
    }
   }
   if model.loading && model.connections.isEmpty {Section{ProgressView("Checking connections…")}}
   if let error=model.error {Section{Text(error).font(.footnote).foregroundStyle(.secondary);Button("Refresh"){Task{await model.reload()}}}}
   ForEach(model.connections){connection in
    Section {
     VStack(alignment:.leading,spacing:6){HStack(spacing:12){ConnectAppMark(name:connection.name,presetID:connection.presetId);Text(connection.name).font(.headline)};Text(connection.url).font(.caption).foregroundStyle(.secondary).textSelection(.enabled);Label(connection.isEnabled ? connection.statusLabel:"Disabled in Chat",systemImage:connection.isConnected ? "checkmark.circle":"exclamationmark.circle").font(.subheadline).foregroundStyle(connection.isConnected ? liveGreen:Color.secondary)}
     if connection.isConnected && !accountLibrary {
      if connection.tools.isEmpty{Text("No tools are available through this grant.").font(.footnote).foregroundStyle(.secondary)}
      DisclosureGroup("Advanced tools and permissions") {
       if connection.enabled != nil{NavigationLink("Chat permissions"){MCPConnectionPermissions(model:model,connection:connection)}}
       ForEach(connection.tools){tool in
        NavigationLink{MCPToolReview(model:model,connection:connection,tool:tool)}label:{VStack(alignment:.leading,spacing:4){Text(tool.name).font(.subheadline.weight(.medium));if let description=tool.description{Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(3)}}}.disabled(!connection.isEnabled)
       }
      }
     } else if connection.status != "disconnected" {
      Text(connection.status=="authorization_required" ? "Finish authorization in your browser, then refresh here. Canceling leaves this step available to retry.":"Access has not been verified. Retry to check this server’s available capabilities.").font(.footnote).foregroundStyle(.secondary)
     }
     HStack {
      if connection.status=="disconnected" {Button("Add a new connection"){adding=true}}
      else {
       Button(connection.status=="authorization_required" ? "Authorize":"Reconnect"){Task{if let response=await model.retry(connection){authorize(response)}}}
       Spacer()
       Button("Disconnect",role:.destructive){Task{await model.disconnect(connection)}}
      }
     }
    }
   }
   if !model.loading && model.connections.isEmpty && model.error==nil {Section{Text("No remote services connected. You can use Tormie without adding one.").foregroundStyle(.secondary)}}
  }.navigationTitle(accountLibrary ? "Account connections":"Remote services").navigationBarTitleDisplayMode(.inline).settingsDone()
   .disabled(model.busy)
   .refreshable{await model.reload()}
   .toolbar{ToolbarItem(placement:.primaryAction){Button("Refresh",systemImage:"arrow.clockwise"){Task{await model.reload()}}.disabled(model.loading||model.busy)}}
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
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   Form {
    Section("Server") {
     TextField("Name",text:$name).textContentType(.none).accessibilityIdentifier("mcp-name")
     TextField("https://server.example/mcp",text:$address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel("Remote HTTPS server URL").accessibilityIdentifier("mcp-url")
    }
    Section("Authentication") {
     Picker("Method",selection:$authType){Text("None").tag("none");Text("Bearer token").tag("bearer");Text("OAuth in browser").tag("oauth")}
     if authType=="bearer"{SecureField("Bearer token",text:$token).textContentType(.none).textInputAutocapitalization(.never).autocorrectionDisabled().privacySensitive().accessibilityIdentifier("mcp-token")}
     Text("Tokens go directly to Tormie’s shared service for this connection. They are kept out of chat, model requests and local drafts. OAuth opens the service’s authorization page in your browser.").font(.footnote).foregroundStyle(.secondary)
    }
    Section {
     Text("The shared service will contact this server and list its available tools. Review a tool and its arguments before running it. A tool may read or change data on the connected service.").font(.footnote).foregroundStyle(.secondary)
     if let error=model.error{Text(error).font(.footnote).foregroundStyle(.secondary)}
    }
   }.navigationTitle("MCP connection").navigationBarTitleDisplayMode(.inline)
    .toolbar {
     ToolbarItem(placement:.cancellationAction){Button("Cancel"){token="";dismiss()}.disabled(model.busy)}
     ToolbarItem(placement:.confirmationAction){Button(model.busy ? "Connecting…":"Connect"){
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
 var body:some View {
  Form {
   Section("External tool") {
    LabeledContent("Server",value:connection.name)
    Text(connection.url).font(.caption).foregroundStyle(.secondary)
    Text(tool.name).font(.headline)
    if let description=tool.description{Text(description).font(.subheadline).foregroundStyle(.secondary)}
    Text("The server supplies this description. Review the arguments and the service’s permissions before running it.").font(.footnote).foregroundStyle(.secondary)
    DisclosureGroup("Input schema"){Text(tool.inputSchema.pretty).font(.caption.monospaced()).textSelection(.enabled)}
   }
   Section("Arguments · JSON object") {
    MCPArgumentsEditor(text:$arguments).frame(minHeight:140)
    Text("Only these arguments go to this tool. Your Tormie records and conversation are not added. The tool may read or change external data.").font(.footnote).foregroundStyle(.secondary)
    Button(model.busy ? "Running…":"Review and run"){confirming=true}.disabled(model.busy || (try? MCPConnectionWire.arguments(arguments))==nil)
   }
   if let error=model.error{Section{Text(error).font(.footnote).foregroundStyle(.secondary)}}
   if let result {Section("Tool result · from connected server"){Text(result.pretty).font(.body.monospaced()).textSelection(.enabled);Text("This result is separate from your records and has not been sent to a model.").font(.footnote).foregroundStyle(.secondary)}}
  }.navigationTitle("Review tool").navigationBarTitleDisplayMode(.inline)
   .confirmationDialog("Run \(tool.name) on \(connection.name)?",isPresented:$confirming,titleVisibility:.visible){Button("Run tool"){Task{result=await model.call(connectionID:connection.id,tool:tool,arguments:arguments)}};Button("Cancel",role:.cancel){}}message:{Text("Send the reviewed arguments to this external server. Depending on the tool, it can read or change data under this connection’s grant.")}
 }
}

// JSON must retain literal quotes and dashes while typing on a real keyboard.
private struct MCPArgumentsEditor:UIViewRepresentable {
 @Binding var text:String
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
  view.accessibilityLabel="Tool arguments"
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
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   Form {
    Section{HStack(spacing:12){ConnectAppMark(name:preset.name,presetID:preset.id);Text(preset.name).font(.headline)};Text(preset.description).foregroundStyle(.secondary)}
    if preset.authType=="bearer"{Section("Authentication"){SecureField("Service access token",text:$token).textInputAutocapitalization(.never).autocorrectionDisabled().privacySensitive()}}
    Section{Text("Connecting discovers available tools. Chat asks before running a tool unless you explicitly allow it in this connection’s permissions. Credentials stay outside Chat.").font(.footnote).foregroundStyle(.secondary)}
    if let error=model.error{Section{Text(error).font(.footnote).foregroundStyle(.secondary)}}
   }.navigationTitle("Connect service").navigationBarTitleDisplayMode(.inline)
    .toolbar{
     ToolbarItem(placement:.cancellationAction){Button("Cancel"){token="";dismiss()}.disabled(model.busy)}
     ToolbarItem(placement:.confirmationAction){Button(model.busy ? "Connecting…":"Connect"){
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
 init(model:AgentConnectionsModel,connection:MCPConnection){self.model=model;self.connection=connection;_enabled=State(initialValue:connection.isEnabled);_grants=State(initialValue:Set(connection.autoApprovedTools ?? []))}
 var body:some View {
  Form {
   Section{Toggle("Enable in Chat",isOn:$enabled);Text("Disabling removes this service from Chat discovery and prevents pending tool calls.").font(.footnote).foregroundStyle(.secondary)}
   Section("Allow without asking") {
    Text("Chat normally asks before every call. Select only tools you want to run automatically. These calls send the arguments chosen during Chat to this service and may read or change external data.").font(.footnote).foregroundStyle(.secondary)
    ForEach(connection.tools){tool in Toggle(tool.name,isOn:Binding(get:{grants.contains(tool.name)},set:{if $0{grants.insert(tool.name)}else{grants.remove(tool.name)};saved=false}))}
    Text("Service descriptions and annotations do not grant permission.").font(.footnote).foregroundStyle(.secondary)
   }
   Section{Button("Save permissions"){Task{saved=await model.policy(connection,enabled:enabled,tools:grants.sorted())}}.disabled(model.busy);if saved{Text("Connection permissions saved.").font(.footnote).foregroundStyle(.secondary)};if let error=model.error{Text(error).font(.footnote).foregroundStyle(.secondary)}}
  }.navigationTitle(connection.name).navigationBarTitleDisplayMode(.inline)
 }
}
