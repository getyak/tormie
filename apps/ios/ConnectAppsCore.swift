import Foundation

enum ConnectAppCategory:String,CaseIterable,Identifiable {
 case forYou,all,productivity,development,other
 var id:String{rawValue}
 var label:String{switch self{case .forYou:"For You";case .all:"All";case .productivity:"Productivity";case .development:"Developer tools";case .other:"Other"}}
}

enum ConnectAppGroup:CaseIterable,Identifiable {
 case publicSources,accounts,advanced
 var id:Self{self}
 var label:String {
  switch self {
  case .accounts:"Connect an account"
  case .publicSources:"Public sources"
  case .advanced:"Advanced setup"
  }
 }
 init(preset:MCPConnectionPreset){
  switch preset.flow ?? preset.authType {
  case "browser","oauth":self = .accounts
  case "public","none":self = .publicSources
  default:self = .advanced
  }
 }
}

/// Names and endpoint lookalikes never establish preset identity or imply a grant.
enum ConnectAppsCatalog {
 static func presets(_ values:[MCPConnectionPreset],category selected:ConnectAppCategory,query:String)->[MCPConnectionPreset] {
  values.filter{preset in
   let category=preset.category.flatMap(ConnectAppCategory.init(rawValue:)) ?? .other
   return (selected == .all || category==selected) && matches(query,in:[preset.name,preset.description,preset.accessSummary ?? ""])
  }
 }
 static func recommendations(_ values:[MCPConnectionPreset])->[MCPConnectionPreset] {
  values.filter{$0.available && ($0.recommended ?? (ConnectAppGroup(preset:$0) != .advanced))}
 }
 static func connections(_ values:[MCPConnection],query:String)->[MCPConnection] {
  values.filter{matches(query,in:[$0.name,$0.account?.email ?? "",$0.url])}
 }
 static func connectedCount(_ values:[MCPConnection])->Int{values.filter(\.isConnected).count}
 static func existing(preset:MCPConnectionPreset,connections:[MCPConnection])->[MCPConnection] {
  connections.filter{$0.presetId==preset.id && $0.status != "disconnected"}
 }
 private static func matches(_ query:String,in fields:[String])->Bool {
  let haystack=fields.joined(separator:" ")
  return query.split(whereSeparator:\.isWhitespace).allSatisfy{haystack.range(of:String($0),options:[.caseInsensitive,.diacriticInsensitive]) != nil}
 }
}
