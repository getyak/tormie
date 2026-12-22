import Foundation

@main struct ConnectAppsTests {
 static func main()throws {
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");exit(1)}}
  check(PluginArtwork.file(name:"Notion",preset:nil,skill:false)==nil,"Custom names cannot impersonate a provider")
  check(PluginArtwork.file(name:"Custom",preset:"context7-public",skill:false)=="context7","Both Context7 entries share the brand")
  check(PluginArtwork.file(name:"Writer",preset:nil,skill:true)=="skill-writer","Installed methods keep their artwork")
  check(PluginArtwork.seed("文章")==PluginArtwork.seed("文章 ") && PluginArtwork.seed("文章") != PluginArtwork.seed("writing"),"Custom artwork is stable")
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  let connections=try decoder.decode([MCPConnection].self,from:Data(#"[{"id":"custom","name":"Notion","url":"https://mcp.notion.com/mcp","status":"connected","auth_type":"none","tools":[]},{"id":"pending","name":"Synthetic Linear","url":"https://synthetic.invalid/mcp","status":"authorization_required","auth_type":"oauth","preset_id":"linear","tools":[]},{"id":"notion","name":"Synthetic workspace","url":"https://mcp.notion.com/mcp","status":"connected","auth_type":"oauth","preset_id":"notion","tools":[]},{"id":"old","name":"Synthetic docs","url":"https://synthetic.invalid/docs","status":"disconnected","auth_type":"bearer","preset_id":"context7","tools":[]}]"#.utf8))
  var verified=try decoder.decode(MCPConnection.self,from:Data(#"{"id":"doc","name":"Docs","url":"https://example.invalid","auth_type":"none","status":"connected","tools":[],"grants":[{"agent_id":"tormie","enabled":true,"tools":["query","save"],"auto_approved_tools":["query"]}]}"#.utf8))
  check(verified.accessCaption=="Tormie · 1 of 2 tools can run without asking","Agent access comes from server grants")
  verified.grants=[]
  check(verified.accessCaption=="No Agent access","Connected accounts can have no Agent access")
  let presets=try decoder.decode([MCPConnectionPreset].self,from:Data(#"[{"id":"notion","name":"Notion","description":"Find pages and notes","auth_type":"oauth","available":true,"category":"productivity","recommended":true},{"id":"context7","name":"Context7","description":"Read library documentation","auth_type":"oauth","available":true,"category":"development","icon":"context7","flow":"browser","recommended":true},{"id":"linear","name":"Linear","description":"Plan work","auth_type":"oauth","available":true,"category":"productivity","recommended":true},{"id":"future-provider","name":"Synthetic planner","description":"Organize a project","auth_type":"oauth","available":false,"reason":"Not configured"}]"#.utf8))
  check(ConnectAppsCatalog.connectedCount(connections)==2,"Only verified connected services contribute to the count")
  check(ConnectAppsCatalog.existing(preset:presets[0],connections:connections).map(\.id)==["notion"],"A custom name and URL cannot impersonate a known service")
  check(ConnectAppsCatalog.existing(preset:presets[0],connections:[connections[0]]).isEmpty,"A legacy custom lookalike stays a custom connection")
  check(ConnectAppsCatalog.existing(preset:presets[2],connections:connections).first?.status=="authorization_required","Pending authorization stays manageable without claiming Connected")
  check(ConnectAppsCatalog.existing(preset:presets[1],connections:connections).isEmpty,"Disconnected services do not appear connected in the directory")
  check(Set(ConnectAppsCatalog.presets(presets,category:.productivity,query:"").map(\.id))==["notion","linear"],"The productivity category excludes developer and unknown services")
  check(ConnectAppsCatalog.presets(presets,category:.development,query:"library").map(\.id)==["context7"],"Search intersects the selected category")
  check(ConnectAppsCatalog.presets(presets,category:.all,query:"  NOTION notes  ").map(\.id)==["notion"],"Search matches multiple case-insensitive words across name and description")
  check(ConnectAppsCatalog.presets(presets,category:.all,query:"unmatched").isEmpty,"An unmatched search returns an honest empty result")
  check(ConnectAppsCatalog.presets(presets,category:.other,query:"").map(\.id)==["future-provider"],"Unknown and unavailable service entries stay visible")
  check(ConnectAppsCatalog.connections(connections,query:"SYNTHETIC workspace").map(\.id)==["notion"],"Connected-service search uses the actual account display name")
  check(ConnectAppsCatalog.connections(connections,query:"synthetic.invalid/docs").map(\.id)==["old"],"Disconnected entries remain discoverable in management")
  check(ConnectAppsCatalog.recommendations(presets).map(\.id)==["notion","context7","linear"],"For You keeps the order supplied by the server")
  check(ConnectAppsCatalog.recommendations([presets[3]]).isEmpty,"Unavailable services never become recommendations")
  check(ConnectAppsCatalog.presets(ConnectAppsCatalog.recommendations(presets),category:.all,query:"documentation").map(\.id)==["context7"],"Recommendation search stays tied to actual catalog text")
  check(presets[1].icon=="context7" && ConnectAppGroup(preset:presets[1]) == .accounts,"Server metadata selects the brand icon and browser workflow")
  check(ConnectAppsCatalog.existing(preset:presets[0],connections:[connections[2],connections[2]]).count==2,"Directory retains each matching account for explicit selection")
  print("\(checks) Connect Apps catalog checks, 0 failures")
 }
}
