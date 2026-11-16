import Foundation

enum ConnectAppCategory:String,CaseIterable,Identifiable {
 case forYou,all,productivity,development,other
 var id:String{rawValue}
 var label:String{switch self{case .forYou:"For You";case .all:"All";case .productivity:"Productivity";case .development:"Developer tools";case .other:"Other"}}
}

/// Presentation over authenticated service facts. Names and endpoint lookalikes
/// never establish preset identity or imply a connection/Agent grant.
enum ConnectAppsCatalog {
 static func category(presetID:String)->ConnectAppCategory {
  switch presetID{case "notion","linear":.productivity;case "github","context7","deepwiki":.development;default:.other}
 }
 static func presets(_ values:[MCPConnectionPreset],category selected:ConnectAppCategory,query:String)->[MCPConnectionPreset] {
  values.filter{(selected == .all || category(presetID:$0.id)==selected) && matches(query,in:[$0.name,$0.description,detail($0)])}
   .sorted{left,right in if left.available != right.available{return left.available};return left.name.localizedStandardCompare(right.name) == .orderedAscending}
 }
 /// Curated by common use cases, never inferred from a person's records.
 static func recommendations(_ values:[MCPConnectionPreset],query:String="")->[MCPConnectionPreset] {
  let order=["notion","linear","github","context7","deepwiki"]
  return order.compactMap{id in values.first{$0.id==id && $0.available && matches(query,in:[$0.name,$0.description,detail($0)])}}
 }
 static func recommendationReason(_ id:String)->String {
  switch id{case "notion":"Bring workspace pages into a conversation.";case "linear":"Turn project questions into clear next steps.";case "github":"Explore the code and issues behind your work.";case "context7":"Check current documentation while building.";default:"Learn how a public repository works."}
 }
 static func connections(_ values:[MCPConnection],query:String)->[MCPConnection] {
  values.filter{matches(query,in:[$0.name,$0.url])}
 }
 static func connectedCount(_ values:[MCPConnection])->Int{values.filter(\.isConnected).count}
 static func existing(preset:MCPConnectionPreset,connections:[MCPConnection])->MCPConnection? {
  let owned=connections.filter{$0.presetId==preset.id && $0.status != "disconnected"}
  return owned.first(where:\.isConnected) ?? owned.first
 }
 static func mark(presetID:String?,name:String)->String {
  switch presetID{case "notion":"N";case "linear":"L";case "github":"GH";case "context7":"C7";case "deepwiki":"DW";case "managed":"T";default:String(name.prefix(1)).uppercased()}
 }
 static func detail(_ preset:MCPConnectionPreset)->String {
  switch preset.id {
  case "notion":"Find pages and work with your workspace."
  case "linear":"Find issues and plan your work."
  case "github":"Explore repositories, issues, and pull requests."
  case "context7":"Find current library documentation."
  case "deepwiki":"Ask questions about public repositories."
  case "managed":"Use tools provided by your Tormie service."
  default:preset.description
  }
 }
 private static func matches(_ query:String,in fields:[String])->Bool {
  let haystack=fields.joined(separator:" ")
  return query.split(whereSeparator:\.isWhitespace).allSatisfy{haystack.range(of:String($0),options:[.caseInsensitive,.diacriticInsensitive]) != nil}
 }
}
