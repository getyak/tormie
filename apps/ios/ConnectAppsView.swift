import SwiftUI

private enum ConnectAppSheet:Identifiable {
 case custom(owner:String),preset(MCPConnectionPreset,owner:String)
 var owner:String{switch self{case .custom(let owner):owner;case .preset(_,let owner):owner}}
 var id:String{switch self{case .custom:"custom:"+owner;case .preset(let preset,_):"preset:"+preset.id+":"+owner}}
}
private struct ConnectAppRoute:Hashable{let id:String}

struct ConnectAppsView:View {
 let store:WorkspaceStore
 @State private var model=AgentConnectionsModel()
 @State private var query=""
 @State private var category:ConnectAppCategory = .forYou
 @State private var sheet:ConnectAppSheet?
 @State private var destination:ConnectAppRoute?
 @State private var createdConnection:String?
 @State private var connectedApps=false
 @State private var managedPresetID:String?
 @Environment(\.interfaceLanguage) private var language
 @Environment(\.openURL) private var openURL
 @Environment(\.dismiss) private var dismiss
 private var bound:Bool{model.isBound(owner:store.identity)}
 private var presets:[MCPConnectionPreset] {
  if category == .forYou && query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty{return ConnectAppsCatalog.recommendations(model.presets)}
  return ConnectAppsCatalog.presets(model.presets,category:category == .forYou ? .all:category,query:query)
 }
 private var matchingConnections:[MCPConnection]{ConnectAppsCatalog.connections(model.connections,query:query)}
 var body:some View {
  List {
   if bound {
    Section {
     VStack(alignment:.leading,spacing:6){
      directoryHeader
      ScrollView(.horizontal){
       HStack(spacing:8){ForEach(ConnectAppCategory.allCases){item in
        Button{category=item}label:{Text(item.localizedLabel(language:language)).font(.subheadline).padding(.horizontal,14).padding(.vertical,8)
         .background(category == item ? liveGreen : livePaper,in:Capsule())
         .foregroundStyle(category == item ? Color(uiColor:.systemBackground) : liveInk).frame(minHeight:44).contentShape(Rectangle())}
         .buttonStyle(.plain)
         .accessibilityAddTraits(category==item ? .isSelected:[])
         .accessibilityIdentifier("connect-category-"+item.rawValue)
       }}
      }.scrollIndicators(.hidden)
     }.padding(.vertical,4)
    }.listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
    if let error=model.error{ConnectAppsError(message:error){Task{await model.reload()}}}
    if !query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && !matchingConnections.isEmpty {
     Section(language.text(.iosAppsYourConnections)){ForEach(matchingConnections){connection in
      NavigationLink{ConnectedAppDetail(store:store,model:model,connectionID:connection.id)}label:{ConnectedAppLabel(connection:connection)}
     }}
    }
    if let error=model.presetsError{ConnectAppsError(message:error){Task{await model.reload()}}}
    if model.loading && model.presets.isEmpty {
     Section{ProgressView(language.text(.iosAppsLoading))}
    }else if !presets.isEmpty {
     ForEach(ConnectAppGroup.allCases){group in
      let entries=presets.filter{ConnectAppGroup(preset:$0)==group}
      if !entries.isEmpty {
       Section {
        ForEach(entries){preset in
         let existing=ConnectAppsCatalog.existing(preset:preset,connections:model.connections)
         ConnectAppDirectoryRow(preset:preset,group:group,existing:existing,busy:model.busy || (existing.isEmpty && !model.hasConnectionSnapshot)){
          select(preset,group:group,existing:existing)
         }.listRowInsets(EdgeInsets(top:8,leading:16,bottom:8,trailing:16))
        }
       } header: { Text(group.localizedLabel(language:language)) }
      }
     }
    }else if model.presetsError==nil && !model.loading {
     Section{ContentUnavailableView(language.text(.iosAppsNoMatching),systemImage:"magnifyingglass",description:Text(language.text(.iosAppsNoMatchingHint)))}
    }
    if store.config?.capabilities.unifiedCapabilities==true {
     Section(language.text(.iosAppsInTormie)) {
      NavigationLink{CapabilitySettingsView(store:store,agentID:store.selectedConversationAgentID,appPresets:model.connections.compactMapPresets)}label:{
       HStack(spacing:12){ConnectAppMark(name:"Tormie notes",presetID:"tormie-notes");VStack(alignment:.leading,spacing:4){Text(language.text(.iosAppsTormieNotes));Text(language.text(.iosAppsTormieNotesDetail)).font(.caption).foregroundStyle(.secondary)};Spacer();Text(language.text(.iosAppsUse)).font(.subheadline).foregroundStyle(settingsTint)}
      }.accessibilityIdentifier("connect-use-notes")
      NavigationLink{CapabilitySettingsView(store:store,agentID:store.selectedConversationAgentID,appPresets:model.connections.compactMapPresets)}label:{HStack(spacing:12){ConnectAppMark(name:"Skills and Mac abilities",presetID:"skills");VStack(alignment:.leading,spacing:4){Text(language.text(.iosAppsSkillsMac));Text(language.text(.iosAppsSkillsMacDetail)).font(.caption).foregroundStyle(.secondary)}}}
     }
    }
    Section {
     Button{if let owner=model.boundOwnerKey{sheet = .custom(owner:owner)}}label:{Label(language.text(.iosAppsAddCustomMCP),systemImage:"plus")}.disabled(model.busy)
      .accessibilityIdentifier("mcp-add")
    }footer:{Text(language.text(.iosAppsFooter))}
   }else{Section{ProgressView(language.text(.iosAppsCheckingAccount))}}
  }
   .tint(settingsTint).navigationTitle(language.text(.iosAppsConnectTitle)).navigationBarTitleDisplayMode(.inline).settingsDone()
   .safeAreaInset(edge:.bottom){TormieSearchBar(prompt:language.text(.iosAppsSearch),query:$query,identifier:"connect-apps-search",background:notesCanvas)}
   .refreshable{await model.reload()}
   .navigationDestination(isPresented:$connectedApps){ConnectedAppsView(store:store,model:model,presetID:managedPresetID)}
   .navigationDestination(item:$destination){route in ConnectedAppDetail(store:store,model:model,connectionID:route.id)}
   .sheet(item:$sheet,onDismiss:{if bound,let id=createdConnection{destination=ConnectAppRoute(id:id)};createdConnection=nil}){route in
    ConnectAppForm(model:model,route:route){response in
     guard bound,model.boundOwnerKey==route.owner else{return};createdConnection=response.connection.id
     ConnectBrowserAuthorization.open(response,model:model,owner:store.identity,openURL:openURL)
    }
   }
   .task(id:store.connectionOwnerEpoch){
    let workspace=store,owner=store.identity,epoch=store.connectionOwnerEpoch
    await model.activate(owner:owner,client:store.client,agentID:"tormie",accountLibrary:true,ownerIsCurrent:{[weak workspace] in owner != nil && epoch != nil && workspace?.identity==owner && workspace?.connectionOwnerEpoch==epoch})
   }
   .modifier(ConnectAuthorizationRefresh(store:store,model:model))
 }
 private func select(_ preset:MCPConnectionPreset,group:ConnectAppGroup,existing:[MCPConnection]){
  if existing.count>1 {
   managedPresetID=preset.id;connectedApps=true
  }else if let connection=existing.first {
   destination=ConnectAppRoute(id:connection.id)
  }else if let owner=model.boundOwnerKey,model.hasConnectionSnapshot {
   if group == .advanced{sheet = .preset(preset,owner:owner);return}
   let epoch=store.connectionOwnerEpoch
   Task {
    guard bound,store.connectionOwnerEpoch==epoch,model.boundOwnerKey==owner,
     let response=await model.add(preset:preset),bound,store.connectionOwnerEpoch==epoch else{return}
    destination=ConnectAppRoute(id:response.connection.id)
    ConnectBrowserAuthorization.open(response,model:model,owner:store.identity,openURL:openURL)
   }
  }
 }
 @ViewBuilder private var directoryHeader:some View {
  ViewThatFits(in:.horizontal) {
   HStack(spacing:12){setupButton;Spacer(minLength:0);connectedButton}
   VStack(alignment:.leading,spacing:4){setupButton;connectedButton}
  }
 }
 private var setupButton:some View {
  Button{store.requestedConnectionSetup=true;dismiss()}label:{
   HStack(spacing:6){Text(language.text(.iosSetup)).fixedSize(horizontal:false,vertical:true);Image(systemName:"arrow.up.right").font(.caption)}.font(.subheadline).frame(minHeight:44,alignment:.leading)
  }.buttonStyle(.plain).foregroundStyle(settingsTint).accessibilityIdentifier("connect-setup-assistant")
 }
 private var connectedButton:some View {
  Button{managedPresetID=nil;connectedApps=true}label:{
   let count = ConnectAppsCatalog.connectedCount(model.connections)
   Text(model.hasConnectionSnapshot && count > 0 ? language.text(.iosAppsConnectedCount).replacingOccurrences(of:"{count}",with:String(count)) : language.text(.agentConnections))
    .font(.subheadline).monospacedDigit().padding(.horizontal, 12).padding(.vertical, 8)
    .background(liveGreen.opacity(0.09), in: Capsule())
    .frame(minHeight:44).contentShape(Rectangle())
  }.buttonStyle(.plain).foregroundStyle(settingsTint).accessibilityIdentifier("connect-apps-connected")
 }
}

private struct ConnectAppDirectoryRow:View {
 let preset:MCPConnectionPreset
 let group:ConnectAppGroup
 let existing:[MCPConnection]
 let busy:Bool
 var action:()->Void
 @Environment(\.dynamicTypeSize) private var textSize
 @Environment(\.interfaceLanguage) private var language
 private var unavailable:Bool{!preset.available && existing.isEmpty}
 private var actionLabel:String{!existing.isEmpty ? language.text(.iosAppsManage):group == .publicSources ? language.text(.iosCapabilityAdd):language.text(.iosAppsConnect)}
 private var buttonTitle:String{unavailable ? language.text(.iosAppsUnavailable):actionLabel}
 var body:some View {
  VStack(alignment:.leading,spacing:8){
   HStack(alignment:.top,spacing:12){
    ConnectAppMark(name:preset.name,presetID:preset.id)
    VStack(alignment:.leading,spacing:4){
     Text(preset.name).font(.body.weight(.medium))
     Text(preset.description).font(.footnote).foregroundStyle(liveReadingAnnotation).fixedSize(horizontal:false,vertical:true)
     if let summary=preset.accessSummary{Text(summary).font(.caption).foregroundStyle(liveReadingAnnotation).fixedSize(horizontal:false,vertical:true)}
    }
    if !textSize.isAccessibilitySize{Spacer(minLength:0);actionButton}
   }
   if textSize.isAccessibilitySize{actionButton.padding(.leading,52)}
   if unavailable{Text(preset.reason ?? language.text(.iosAppsUnavailableYet)).font(.caption).foregroundStyle(.secondary).padding(.leading,52)}
  }.padding(.vertical,6).accessibilityElement(children:.contain)
 }
 private var actionButton:some View {
  Button(action:action){Text(buttonTitle).font(.subheadline).fixedSize(horizontal:!textSize.isAccessibilitySize,vertical:true)
   .padding(.horizontal,12).padding(.vertical,8).background(liveGreen.opacity(0.1),in:Capsule())
   .frame(minWidth:44,minHeight:44).contentShape(Rectangle())}
   .buttonStyle(.plain).foregroundStyle(settingsTint)
   .disabled(busy || unavailable)
   .accessibilityLabel(buttonTitle+" "+preset.name)
   .accessibilityIdentifier("connect-app-"+preset.id)
 }
}

private extension Array where Element==MCPConnection {
 var compactMapPresets:[String:String] {
  reduce(into:[:]){result,app in result[app.id]=app.presetId}
 }
}

struct ConnectAppMark:View {
 let name:String
 var presetID:String?
 var skill=false
 private var image:UIImage? {
  guard let file=PluginArtwork.file(name:name,preset:presetID,skill:skill),
        let url=Bundle.main.url(forResource:file,withExtension:"png",subdirectory:"ConnectApps") else{return nil}
  return UIImage(contentsOfFile:url.path)
 }
 var body:some View {
  let seed=Int(PluginArtwork.seed(name))
  let tint:[Color]=[.teal,.indigo,.orange,.purple,.blue,.green]
  let symbols=skill ? ["book.closed.fill","pencil.and.scribble","square.stack.3d.up.fill","bookmark.fill","lightbulb.fill","leaf.fill"]:["cube.fill","square.stack.3d.down.right.fill","square.grid.2x2.fill","bolt.horizontal.fill","server.rack","puzzlepiece.fill"]
  let color=tint[seed % tint.count]
  let shape=RoundedRectangle(cornerRadius:10)
  Group {
   if let image{
    Image(uiImage:image).resizable().scaledToFit().padding(skill || ["linear","context7","context7-public"].contains(presetID ?? "") ? 0:6)
     .background(Color.white)
   }else if presetID=="managed"{TormieMark(size:38)}
   else if presetID=="tormie-notes"{Image(systemName:"note.text").font(.title3).foregroundStyle(settingsTint)}
   else if presetID=="account-conversations"{Image(systemName:"bubble.left.and.bubble.right.fill").font(.title3).foregroundStyle(settingsTint)}
   else if presetID=="skills"{Image(systemName:"square.stack.3d.up").font(.title3).foregroundStyle(settingsTint)}
   else{Image(systemName:symbols[(seed >> 8) % symbols.count]).font(.title3).foregroundStyle(color)}
  }.frame(width:40,height:40).background(color.opacity(0.11)).clipShape(shape)
   .overlay(shape.strokeBorder(Color.primary.opacity(0.07))).accessibilityHidden(true)
 }
}

private struct ConnectedAppLabel:View {
 let connection:MCPConnection
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  HStack(spacing:12){
   ConnectAppMark(name:connection.name,presetID:connection.presetId)
   VStack(alignment:.leading,spacing:4){
    Text(connection.name)
    if let email=connection.account?.email{Text(email).font(.caption).foregroundStyle(.secondary)}
    Text(connection.localizedStatusLabel(language:language)).font(.caption).foregroundStyle(connection.isConnected ? settingsTint:Color.secondary)
    if let access=connection.localizedAccessCaption(language:language){Text(access).font(.caption).foregroundStyle(.secondary)}
   }
  }.padding(.vertical,4)
 }
}

private struct ConnectedAppsView:View {
 let store:WorkspaceStore
 var model:AgentConnectionsModel
 var presetID:String?
 @State private var query=""
 @Environment(\.interfaceLanguage) private var language
 private var bound:Bool{model.isBound(owner:store.identity)}
 private var matches:[MCPConnection] {
  ConnectAppsCatalog.connections(model.connections.filter{presetID==nil || $0.presetId==presetID},query:query)
 }
 var body:some View {
  List {
   if bound {
    if let error=model.error{ConnectAppsError(message:error){Task{await model.reload()}}}
    if matches.isEmpty {
     if model.loading{ProgressView(language.text(.iosAppsCheckingConnections))}
     else if model.hasConnectionSnapshot && model.error==nil{ContentUnavailableView(query.isEmpty ? language.text(.iosAppsNoConnected):language.text(.iosAppsNoMatchingConnections),systemImage:"link",description:Text(query.isEmpty ? language.text(.iosAppsNoConnectedHint):language.text(.iosAppsNoMatchingConnectionsHint)))}
    }
    Section {ForEach(matches.filter{$0.status != "disconnected"}){connection in
     NavigationLink{ConnectedAppDetail(store:store,model:model,connectionID:connection.id)}label:{ConnectedAppLabel(connection:connection)}
    }}
    if matches.contains(where:{$0.status=="disconnected"}){
     Section(language.text(.iosAppsDisconnected)){ForEach(matches.filter{$0.status=="disconnected"}){connection in
      NavigationLink{ConnectedAppDetail(store:store,model:model,connectionID:connection.id)}label:{ConnectedAppLabel(connection:connection)}
     }}
    }
   }else{ProgressView(language.text(.iosAppsCheckingAccount))}
  }.navigationTitle(language.text(.iosAppsConnectedTitle)).navigationBarTitleDisplayMode(.inline).settingsDone()
   .safeAreaInset(edge:.bottom){TormieSearchBar(prompt:language.text(.iosAppsSearchConnections),query:$query,identifier:"connect-connections-search")}
   .refreshable{await model.reload()}.task{if bound{await model.reload()}}
   .modifier(ConnectAuthorizationRefresh(store:store,model:model))
 }
}

private struct ConnectedAppDetail:View {
 let store:WorkspaceStore
 var model:AgentConnectionsModel
 let connectionID:String
 @State private var disconnecting=false
 @State private var additionalConnection:ConnectAppRoute?
 @Environment(\.interfaceLanguage) private var language
 @Environment(\.openURL) private var openURL
 private var bound:Bool{model.isBound(owner:store.identity)}
 private var connection:MCPConnection?{bound ? model.connections.first{$0.id==connectionID}:nil}
 private var disconnectTitle:String{language.text(.iosAppsDisconnectNamed).replacingOccurrences(of:"{name}",with:connection?.name ?? language.text(.iosAppsThisService))}
 var body:some View {
  List {
   if let connection {
    Section{ConnectedAppLabel(connection:connection)
     Text(connection.url).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
     if connection.isConnected{Text(language.text(.iosAppsToolsAvailable).replacingOccurrences(of:"{count}",with:String(connection.tools.count))).font(.subheadline).foregroundStyle(.secondary)}
     if case .string(let reason)? = connection.error{Text(language.connectionErrorText(reason)).font(.subheadline).foregroundStyle(.secondary)}
     else if connection.status=="authorization_required"{Text(language.text(.iosAppsFinishSignIn)).font(.subheadline).foregroundStyle(.secondary)}
    }
    if let error=model.error{ConnectAppsError(message:error){Task{await model.reload()}}}
    if connection.isConnected {
     Section {
      NavigationLink{ConnectAgentPicker(store:store,appPresets:model.connections.compactMapPresets)}label:{Label(language.text(.iosAppsChooseAgentAccess),systemImage:"person.crop.circle.badge.checkmark")}
       .accessibilityIdentifier("connect-choose-agent")
     }footer:{Text(language.text(.iosAppsChooseAgentFooter))}
     Section(language.text(.iosNoteAccessAvailableTools)) {
      ForEach(connection.tools){tool in
       VStack(alignment:.leading,spacing:4) {
        Text(tool.name).font(.subheadline.weight(.medium))
        if let description=tool.description{Text(description).font(.caption).foregroundStyle(.secondary)}
       }
      }
     }
    }
    if connection.status != "disconnected" {
     Section {
      Button(connection.status=="authorization_required" ? language.text(.iosAppsContinueAuth):language.text(.iosAppsRefreshConnection)){
       Task{if bound,let response=await model.retry(connection){ConnectBrowserAuthorization.open(response,model:model,owner:store.identity,openURL:openURL)}}
      }.disabled(model.busy).accessibilityIdentifier("connect-reauthorize")
      if connection.isConnected,let preset=model.presets.first(where:{$0.id==connection.presetId && $0.available}),ConnectAppGroup(preset:preset) == .accounts {
       Button(language.text(.iosAppsAddAnotherAccount)){
        let epoch=store.connectionOwnerEpoch
        Task {
         guard bound,store.connectionOwnerEpoch==epoch,
          let response=await model.add(preset:preset),bound,store.connectionOwnerEpoch==epoch else{return}
         additionalConnection=ConnectAppRoute(id:response.connection.id)
         ConnectBrowserAuthorization.open(response,model:model,owner:store.identity,openURL:openURL)
        }
       }.disabled(model.busy)
      }
      Button(language.text(.iosAppsDisconnect),role:.destructive){disconnecting=true}.disabled(model.busy).accessibilityIdentifier("connect-disconnect")
     }
    }else{Section{Text(language.text(.iosAppsDisconnectedNote)).font(.subheadline).foregroundStyle(.secondary)}}
   }else if model.loading || !bound{ProgressView(language.text(.iosAppsCheckingConnection))}
   else{ContentUnavailableView(language.text(.iosAppsConnectionUnavailable),systemImage:"link",description:Text(language.text(.iosAppsConnectionUnavailableHint)))}
  }.navigationTitle(connection?.name ?? language.text(.iosAppsConnectionFallback)).navigationBarTitleDisplayMode(.inline).settingsDone()
   .navigationDestination(item:$additionalConnection){route in ConnectedAppDetail(store:store,model:model,connectionID:route.id)}
   .refreshable{await model.reload()}.task{if bound{await model.reload()}}
   .modifier(ConnectAuthorizationRefresh(store:store,model:model))
   .confirmationDialog(disconnectTitle,isPresented:$disconnecting,titleVisibility:.visible){
    Button(language.text(.iosAppsDisconnect),role:.destructive){if let connection{Task{await model.disconnect(connection)}}}
    Button(language.text(.iosCancel),role:.cancel){}
   }message:{Text(language.text(.iosAppsDisconnectNote))}
 }
}

struct ConnectAgentPicker:View {
 @Environment(\.interfaceLanguage) private var language
 let store:WorkspaceStore
 var appPresets:[String:String]=[:]
 @State private var agents:[CapabilityAgent]=[]
 @State private var loadedOwner:String?
 @State private var loadedEpoch:UUID?
 @State private var error:String?
 @State private var attempt=0
 var body:some View {
  List {
   Section{Text(language.text(.iosAgentPickerIntro)).font(.subheadline).foregroundStyle(.secondary)}
   if let error{Section{Text(error).foregroundStyle(.secondary);Button(language.text(.iosCardRetry)){attempt+=1}}}
   else if loadedOwner != store.identity?.storageKey || loadedOwner==nil || loadedEpoch != store.connectionOwnerEpoch || loadedEpoch==nil{ProgressView(language.text(.iosAgentPickerLoading))}
   else if agents.isEmpty{ContentUnavailableView(language.text(.iosAgentPickerEmptyTitle),systemImage:"person.crop.circle",description:Text(language.text(.iosAgentPickerEmptyDescription)));Button(language.text(.iosAgentPickerRefresh)){attempt+=1}}
   else{ForEach(agents){agent in NavigationLink(agent.name){CapabilitySettingsView(store:store,agentID:agent.id,appPresets:appPresets)}}}
  }.navigationTitle(language.text(.iosCapabilityAgentAccess)).navigationBarTitleDisplayMode(.inline).settingsDone()
   .task(id:(store.connectionOwnerEpoch?.uuidString ?? "")+":"+String(attempt)){
    agents=[];loadedOwner=nil;loadedEpoch=nil;error=nil
    guard let owner=store.identity,let epoch=store.connectionOwnerEpoch,let client=store.client else{return}
    do{let library=try await client.capabilityLibrary();guard !Task.isCancelled,store.identity==owner,store.connectionOwnerEpoch==epoch else{return};agents=library.agents;loadedOwner=owner.storageKey;loadedEpoch=epoch}
    catch{if !Task.isCancelled,store.identity==owner,store.connectionOwnerEpoch==epoch{self.error=language.text(.iosAgentPickerLoadFailed)}}
   }
 }
}

private struct ConnectAppForm:View {
 var model:AgentConnectionsModel
 let route:ConnectAppSheet
 let onAuthorization:(MCPConnectionResponse)->Void
 var body:some View {
  switch route {
  case .custom:MCPConnectionForm(model:model,expectedOwner:route.owner,onAuthorization:onAuthorization)
  case .preset(let preset,_):MCPPresetForm(model:model,expectedOwner:route.owner,preset:preset,onAuthorization:onAuthorization)
  }
 }
}

private struct ConnectAppsError:View {
 let message:String
 var retry:()->Void
 @Environment(\.interfaceLanguage) private var language
 var body:some View{Section{Text(language.connectionErrorText(message)).font(.footnote).foregroundStyle(.secondary);Button(language.text(.iosCardRetry),action:retry)}}
}

@MainActor private enum ConnectBrowserAuthorization {
 static func open(_ response:MCPConnectionResponse,model:AgentConnectionsModel,owner:WorkspaceIdentity?,openURL:OpenURLAction) {
  guard let owner,model.isBound(owner:owner),let text=response.authorizationUrl else{return}
  guard let base=model.client?.baseURL,let url=MCPConnectionWire.authorizationURL(text,service:base) else{model.error="The sign-in link couldn’t be verified. Refresh this connection and try again.";return}
  openURL(url){accepted in
   Task{@MainActor in if !accepted,model.isBound(owner:owner){model.error="The sign-in page couldn’t be opened. Try continuing authorization again."}}
  }
 }
}

/// Reading connection metadata can finish a pending OAuth handshake; it never
/// recreates the connection, changes grants or dispatches an external tool.
private struct ConnectAuthorizationRefresh:ViewModifier {
 let store:WorkspaceStore
 var model:AgentConnectionsModel
 @Environment(\.scenePhase) private var phase
 private var pending:String{model.connections.filter{$0.retrying==true || $0.status=="connecting" || ($0.status=="authorization_required" && $0.error==nil)}.map(\.id).sorted().joined(separator:",")}
 func body(content:Content)->some View {
  content.onChange(of:phase){_,next in if next == .active,model.isBound(owner:store.identity){Task{await model.reload()}}}
   .task(id:(store.connectionOwnerEpoch?.uuidString ?? "")+":"+String(phase == .active)+":"+pending){
    guard phase == .active,!pending.isEmpty,model.isBound(owner:store.identity) else{return}
    var delay=1.2
    while !Task.isCancelled {
     do{try await Task.sleep(for:.seconds(delay))}catch{return}
     guard !Task.isCancelled,phase == .active,model.isBound(owner:store.identity),!pending.isEmpty else{return}
     await model.refreshPendingConnections()
     delay=min(12,delay*1.45)
    }
   }
 }
}
