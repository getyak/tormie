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

// Asset names are local constants. Display names cannot identify an MCP provider.
enum PluginArtwork {
 static let skills=["decision journal":"journal","enrich note":"enrich","audio to action":"audio",
                    "transcript polisher":"polish","clarity":"clarity","writer":"writer"]
 static func file(name:String,preset:String?,skill:Bool)->String? {
  if skill{return skills[name.trimmingCharacters(in:.whitespacesAndNewlines).lowercased()].map{"skill-"+$0}}
  guard let preset else{return nil}
  if preset=="context7-public"{return "context7"}
  return ["github","linear","notion","gmail","context7","deepwiki"].contains(preset) ? preset:nil
 }
 static func seed(_ name:String)->UInt32 {
  name.trimmingCharacters(in:.whitespacesAndNewlines).lowercased().utf8.reduce(2166136261){($0 ^ UInt32($1)) &* 16777619}
 }
}
