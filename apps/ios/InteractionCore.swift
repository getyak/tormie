import Foundation
import Observation

enum LatestScrollThreshold {
 static func showsArrow(distance: Double, viewport: Double) -> Bool {
  distance.isFinite && viewport.isFinite && viewport > 0 && distance > viewport
 }
}
@MainActor @Observable final class LatestScrollState {
 private(set) var visible = false
 func update(distance: Double, viewport: Double) {
  let next = LatestScrollThreshold.showsArrow(distance: distance, viewport: viewport)
  if visible != next { visible = next }
 }
}

/// Only the two floating chrome views read this state. The record list and page
/// controller receive the reference without observing collapse transitions.
@MainActor @Observable final class ReadingChromeState {
 private(set) var dockCollapsed = false
 private(set) var headerCollapsed = false
 func update(dock: Bool, header: Bool) {
  if dockCollapsed != dock { dockCollapsed = dock }
  if headerCollapsed != header { headerCollapsed = header }
 }
}

struct ReplyJob: Codable, Equatable {
 var parts:[String]
 var noteID:String?
 var sourceQuote:String?=nil
}
struct ReplyQueue: Codable, Equatable {
 var jobs:[ReplyJob]=[]
 mutating func enqueue(_ text:String,noteID:String?,sourceQuote:String?=nil) {
  guard !text.isEmpty else{return}
  jobs.append(ReplyJob(parts:ReplyText.chunks(text),noteID:noteID,sourceQuote:sourceQuote))
 }
 mutating func next()->(String,String?,String?)? {
  guard !jobs.isEmpty,!jobs[0].parts.isEmpty else{return nil}
  let part=jobs[0].parts.removeFirst(),note=jobs[0].noteID,quote=jobs[0].sourceQuote
  if jobs[0].parts.isEmpty{jobs.removeFirst()}
  return (part,note,quote)
 }
 var isEmpty:Bool{jobs.isEmpty}
}
enum ReplyText {
 static func chunks(_ text:String)->[String] {
  let characters=Array(text)
  let endings:Set<Character>=["。","！","？","!","?","\n"]
  let closings:Set<Character>=["”","’","」","』","）",")","】","]","\""]
  var parts:[String]=[],part=""
  for (i,c) in characters.enumerated() {
   part.append(c)
   let last=i==characters.count-1
   let next=last ? nil:characters[i+1]
   let periodEnd=c == "." && (next.map{$0.isWhitespace || closings.contains($0)} ?? true)
   let quotedPeriod=closings.contains(c) && part.dropLast().last == "." && (next.map{$0.isWhitespace} ?? true)
   let terminal=endings.contains(c) || periodEnd || quotedPeriod || (closings.contains(c) && part.dropLast().last.map{endings.contains($0) || closings.contains($0)} == true)
   if last || (terminal && next.map{!closings.contains($0) && !endings.contains($0)} == true){parts.append(part);part=""}
  }
  return parts
 }
}
struct ChatFollowPolicy {
 var following=true
 var userScrolling=false
 var distance=0.0
 mutating func geometry(distance:Double){self.distance=max(0,distance)}
 mutating func userPhase(scrolling:Bool){let wasScrolling=userScrolling;userScrolling=scrolling;if scrolling{following=false}else if wasScrolling && distance<=12{following=true}}
 mutating func resume(){following=true;userScrolling=false}
 mutating func pause(){following=false}
 var mayFollow:Bool{following && !userScrolling}
 func shouldSettleViewport(from old:Double,to new:Double)->Bool {
  mayFollow && distance.isFinite && distance>1 && old.isFinite && new.isFinite && new>0 && abs(new-old)>0.5
 }
}
struct ReadingScrollMetrics: Equatable, Sendable {
 var offset:Double
 var topInset:Double
 var bottomInset:Double
 var viewportHeight:Double
 var contentHeight:Double

 /// Offset is normalized as contentOffset.y + contentInsets.top by the view.
 /// Layout changes and rubber band travel do not represent reading gestures.
 func movement(since previous:Self)->(from:Double,to:Double)? {
  let current=[offset,topInset,bottomInset,viewportHeight,contentHeight]
  let prior=[previous.offset,previous.topInset,previous.bottomInset,previous.viewportHeight,previous.contentHeight]
  guard current.allSatisfy({$0.isFinite}),prior.allSatisfy({$0.isFinite}),
        abs(topInset-previous.topInset)<=0.5,
        abs(bottomInset-previous.bottomInset)<=0.5,
        abs(viewportHeight-previous.viewportHeight)<=0.5,
        abs(contentHeight-previous.contentHeight)<=0.5 else{return nil}
  let range=contentHeight+topInset+bottomInset-viewportHeight
  guard range.isFinite else{return nil}
  let maxScroll=max(0,range)
  let from=min(maxScroll,max(0,previous.offset))
  let to=min(maxScroll,max(0,offset))
  guard from != to else{return nil}
  return (from,to)
 }
}
struct DockPolicy {
 var holdsPosition=false
 var collapsed=false
 var travel=0.0
 var direction=0
 mutating func move(from old:Double,to new:Double){
  guard !holdsPosition else{return}
  if new<20{restore();return}
  let delta=new-old
  guard abs(delta)>0.1 else{return}
  let nextDirection=delta>0 ? 1:-1
  if nextDirection != direction{travel=0;direction=nextDirection}
  travel+=abs(delta)
  if direction>0 && travel>=32{collapsed=true}
  if direction<0 && travel>=16{collapsed=false}
 }
 mutating func resetTravel(){travel=0;direction=0}
 mutating func restore(){guard !holdsPosition else{return};collapsed=false;travel=0;direction=0}
}
enum CaptureDraft {
 static func merge(existing:String,capture:String)->String {existing.isEmpty ? capture:existing+"\n"+capture}
}
struct RecordSwipeDirection {
 var revealed=false
 mutating func begin(x:Double,y:Double)->Bool {
  let result=Self.prioritizesRow(x:x,y:y,revealed:revealed)
  revealed=result && x>0
  return result
 }
 static func prioritizesRow(x:Double,y:Double,revealed:Bool)->Bool {
  guard x.isFinite,y.isFinite,abs(x)>abs(y)*1.5 else{return false}
  return revealed || x>0
 }
}

enum OriginalText {
 static func inspectionText(current:String,citedSnapshot:String?=nil)->String {citedSnapshot ?? current}
 static func validate(_ text:String)->String? {let clean=text.trimmingCharacters(in:.whitespacesAndNewlines);return clean.isEmpty ? nil:text}}

/// A tap used to stop momentum is not an edit request. Time is monotonic.
struct RecordEditIntent {
 private var reading = false
 private var settledAt = -Double.infinity
 mutating func scrollActivity(_ active: Bool, at time: Double) {
  reading = active
  if time.isFinite { settledAt = time + 0.18 }
 }
 func mayEdit(at time: Double) -> Bool { time.isFinite && !reading && time >= settledAt }
}

/// No footer-lifecycle requests: automatic paging requires actual downward travel.
struct RecordPagingPolicy {
  private var requestedCursor: String?
  mutating func request(cursor: String?, loading: Bool, offset: Double, previousOffset: Double,
    viewport: Double, content: Double, bottomInset: Double) -> Bool {
    guard let cursor, !loading, cursor != requestedCursor,
      [offset, previousOffset, viewport, content, bottomInset].allSatisfy(\.isFinite),
      viewport > 0, offset > max(40, viewport * 0.35), offset > previousOffset + 0.5,
      content + bottomInset - offset - viewport < viewport else { return false }
    requestedCursor = cursor
    return true
  }
}
