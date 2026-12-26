import Foundation
@main struct AgentSpaceTests {
 static func main() async throws {
  var checks=0
  func check(_ b:Bool,_ label:String){checks+=1;if !b{print("FAIL \(label)");exit(1)}}
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("space-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  let a=try WorkspaceIdentity(baseURL:URL(string:"https://synthetic.invalid")!,userID:UUID())
  let b=try WorkspaceIdentity(baseURL:URL(string:"https://synthetic.invalid")!,userID:UUID())
  var document=AgentSpaceDocument.empty
  document.soul="A private synthetic draft."
  let disk=AgentSpaceDisk(root:root)
  try await disk.save(owner:a,draft:document,baseline:.empty,revision:2)
  try await disk.save(owner:a,draft:.empty,baseline:.empty,revision:1)
  check(try await disk.load(owner:a)?.draft.soul==document.soul,"Stale cache writes cannot erase edits")
  check(try await disk.load(owner:b)==nil,"Space drafts are isolated by account")
  check(try await disk.load(owner:a,agentID:"other-agent")==nil,"Agents cannot restore another agent’s draft")
  let old=await disk.begin(owner:a)
  let latest=await disk.begin(owner:a)
  try await disk.save(owner:a,draft:document,baseline:.empty,revision:100,session:old)
  var replacement=document;replacement.soul="A new screen’s draft."
  try await disk.save(owner:a,draft:replacement,baseline:.empty,revision:1,session:latest)
  check(try await disk.load(owner:a)?.draft.soul==replacement.soul,"A closed screen cannot overwrite a newer editor session")
  let body=try AgentSpaceWire.body(document)
  check(AgentSpaceWire.key(body)==AgentSpaceWire.key(try AgentSpaceWire.body(document)),"A lost write acknowledgement reuses the same request identity")
  var newer=document;newer.version=1
  check(AgentSpaceWire.key(body) != AgentSpaceWire.key(try AgentSpaceWire.body(newer)),"Rebasing explicitly creates a new request")
  check(document.memory.isEmpty&&document.skills.isEmpty,"A new agent never starts with invented memories or skills")
  check(AgentSpaceLink.allowed("https://example.test/path") && !AgentSpaceLink.allowed("javascript:alert(1)"),"Links only open explicit HTTPS destinations")
  check(!AgentSpaceLink.allowed("https://user:secret@example.test") && !AgentSpaceLink.allowed("https://example.test?access_token=secret"),"Access-bearing links are rejected")
  check(!AgentSpaceLink.allowed("https://example.test/#access_token=synthetic"),"OAuth fragment credentials are not stored as agent links")
  let taskJSON=Data("{\"id\":\"synthetic-task\",\"title\":\"A task\",\"prompt\":\"Synthetic\",\"timezone\":\"UTC\",\"hour\":9,\"minute\":0,\"weekdays\":[1],\"enabled\":false,\"version\":1,\"agent_id\":\"custom-agent\"}".utf8)
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  check(try decoder.decode(AgentSpaceTask.self,from:taskJSON).draft.agentID=="custom-agent","A non-default task retains its Agent identity after wire decoding")
  let schedules=try decoder.decode(AgentTasksResponse.self,from:Data(#"{"tasks":[],"paused":true,"schedules":[{"id":"rule","title":"Synthetic exercise","prompt":"A short exercise","agent_id":"tormie","timezone":"Asia/Shanghai","rrule":"DTSTART;TZID=Asia/Shanghai:20991201T090000\nRRULE:FREQ=DAILY;COUNT=1","scheduled_at":"2099-12-01T01:00:00.000Z","enabled":false,"pending_review":true,"version":2}]}"#.utf8))
  let rule=schedules.all[0]
  check(schedules.paused==true && rule.draft.expectedVersion==2 && rule.card?.state=="draft","Review a draft under account hold without a legacy clock")
  let start=TaskRule.start(rule.rrule!,zone:rule.timezone)!
  check(TaskRule.make(start,zone:rule.timezone)==rule.draft.rrule && TaskRule.cadence(rule.rrule!)=="Once","Preserve wall time and repeat")
  let reply=try decoder.decode(ServiceMessage.self,from:Data(#"{"id":"reply","role":"assistant","text":"Review","created_at":"2026-12-01T01:00:00Z","schedule_cards":[{"id":"rule","title":"Synthetic exercise","timezone":"UTC","rrule":"DTSTART:20991201T010000Z\nRRULE:FREQ=DAILY","state":"active","version":3,"scheduled_at":"2099-12-01T01:00:00Z"}]}"#.utf8))
  let cachedReply=try JSONDecoder().decode(ServiceMessage.self,from:JSONEncoder().encode(reply))
  check(reply.scheduleCards?.first?.scheduledAt != nil && cachedReply==reply,"Chat schedule survives account cache")
  let legacyMessage=Data("{\"id\":\"synthetic-answer\",\"role\":\"assistant\",\"text\":\"A synthetic answer.\",\"created_at\":\"2026-11-03T00:00:00Z\"}".utf8)
  let oldMessage=try decoder.decode(ServiceMessage.self,from:legacyMessage)
  check(oldMessage.memorySources==nil&&oldMessage.spaceVersion==nil,"Older messages without Memory provenance remain readable")
  let attributedJSON=Data("{\"id\":\"synthetic-answer\",\"role\":\"assistant\",\"text\":\"A synthetic answer.\",\"created_at\":\"2026-11-03T00:00:00Z\",\"sources\":[],\"memory_sources\":[{\"record_id\":\"synthetic-original\",\"version\":2,\"quote\":\"Frozen synthetic words.\",\"coordinate\":\"original_text\"}],\"agent_id\":\"tormie\",\"space_version\":3}".utf8)
  let attributed=try decoder.decode(ServiceMessage.self,from:attributedJSON)
  check(attributed.sources?.isEmpty==true&&attributed.memorySources?.first?.version==2&&attributed.spaceVersion==3&&attributed.agentID=="tormie","Wire decoding keeps exact Memory sources separate from explicitly selected originals")
  let cache=try JSONDecoder().decode(ServiceMessage.self,from:JSONEncoder().encode(attributed))
  check(cache.memorySources==attributed.memorySources&&cache.memorySources?.first?.quote=="Frozen synthetic words.","Message cache round trips retain immutable Memory source excerpts")
  let taskResultJSON=Data("{\"slot\":\"synthetic-slot\",\"created_at\":\"2026-11-03T00:00:00Z\",\"run\":{\"id\":\"synthetic-run\",\"status\":\"complete\",\"agent_id\":\"tormie\",\"space_version\":3,\"memory_sources\":[{\"record_id\":\"synthetic-original\",\"version\":2,\"quote\":\"Frozen synthetic words.\"}]}}".utf8)
  let taskResult=try decoder.decode(AgentTaskOccurrence.self,from:taskResultJSON)
  check(taskResult.run.memorySources?.first?.recordID=="synthetic-original"&&taskResult.run.spaceVersion==3,"Task result decoding preserves inspectable Memory provenance and its saved space version")
  print("\(checks) agent space checks, 0 failures")
 }
}
