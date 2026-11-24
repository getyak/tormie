import Foundation
@main struct CoreTests {
 static func main() throws {
  var failures=0,checks=0
  func check(_ yes:Bool,_ name:String){checks+=1;if yes{print("PASS \(name)")}else{failures+=1;print("FAIL \(name)")}}
  let text="他说：「周一见！」然后呢？预算 3.14，链接 a.com/path\n最后一句没有句号"
  check(ReplyText.chunks(text).joined()==text,"Chunking preserves original Unicode punctuation, numbers, links and final text")
  check(ReplyText.chunks("好。接着聊！")==["好。","接着聊！"],"Complete Unicode sentences become separate bubbles")
  check(ReplyText.chunks("First sentence. Second sentence.")==["First sentence."," Second sentence."],"English sentences become separate bubbles without losing whitespace")
  check(ReplyText.chunks("Budget 3.14 at a.com/path. Next.")==["Budget 3.14 at a.com/path."," Next."],"English segmentation preserves decimal numbers and URL punctuation")
  var queue=ReplyQueue();queue.enqueue("A。A2。",noteID:"note-a");queue.enqueue("B。",noteID:"note-b")
  let first=queue.next(),second=queue.next(),third=queue.next()
  check(first?.0=="A。" && second?.0=="A2。" && third?.0=="B。" && third?.1=="note-b","Rapid references retain both replies in FIFO order with their sources")
  var resume=ReplyQueue();resume.enqueue("第一句。第二句。",noteID:"source");_ = resume.next()
  let saved=try JSONEncoder().encode(resume);var restored=try JSONDecoder().decode(ReplyQueue.self,from:saved)
  check(restored.next()?.0=="第二句。" && restored.isEmpty,"Restart resumes pending reply parts without repeating completed parts")
  var chat=ChatFollowPolicy();chat.geometry(distance:140)
  check(chat.mayFollow,"Content growth does not disable an existing bottom-follow state")
  check(chat.shouldSettleViewport(from:800,to:500),"Keyboard viewport changes may settle a reader who is following")
  check(!chat.shouldSettleViewport(from:800,to:800),"Lazy content estimates alone cannot request another bottom scroll")
  check(!chat.shouldSettleViewport(from:800,to:799.75),"Subpixel viewport noise cannot request another bottom scroll")
  chat.userPhase(scrolling:true);chat.geometry(distance:200);chat.userPhase(scrolling:false)
  check(!chat.mayFollow,"New replies do not steal scroll after the user leaves the bottom")
  check(!chat.shouldSettleViewport(from:800,to:500),"Keyboard transitions preserve a paused historical reader")
  chat.userPhase(scrolling:true);chat.geometry(distance:0);chat.userPhase(scrolling:false)
  check(chat.mayFollow,"Returning to the bottom restores follow")
  check(!chat.shouldSettleViewport(from:500,to:800),"An already settled bottom never issues a duplicate viewport scroll")
  var unsettled=ChatFollowPolicy();unsettled.geometry(distance:140)
  check(!unsettled.shouldSettleViewport(from:Double.nan,to:800) && !unsettled.shouldSettleViewport(from:500,to:Double.infinity) && !unsettled.shouldSettleViewport(from:500,to:0),"Invalid viewport measurements cannot initiate settlement")
  var explicitPause=ChatFollowPolicy();explicitPause.pause();explicitPause.geometry(distance:0);explicitPause.userPhase(scrolling:false)
  check(!explicitPause.mayFollow,"Programmatic scrolling cannot undo an old-reference pause")
  check(OriginalText.validate("  导入摘记\n")=="  导入摘记\n" && OriginalText.validate(" \n")==nil,"Original validation preserves whitespace and rejects blank input")
  check(OriginalText.canSaveEdit("",hasSavedAttachment:true) && !OriginalText.canSaveEdit("",hasSavedAttachment:false),"Removing a caption needs a saved attachment")
  let cited="  Meet Alex on Friday.\n",edited="Meet Alex next Monday."
  check(OriginalText.inspectionText(current:edited,citedSnapshot:cited)==cited,"Inspecting an old reference shows its saved text after the current record is edited")
  check(OriginalText.inspectionText(current:edited)==edited,"Direct original inspection uses the current record without a cited snapshot")
  var dock=DockPolicy()
  for i in 1...20{dock.move(from:Double(50+(i-1)*2),to:Double(50+i*2))}
  check(dock.collapsed,"Slow scrolling accumulates enough travel to collapse capture controls")
  for i in 1...10{dock.move(from:Double(90-(i-1)*2),to:Double(90-i*2))}
  check(!dock.collapsed,"Slow reverse scrolling restores capture controls")
  let reading=ReadingScrollMetrics(offset:80,topInset:92,bottomInset:116,viewportHeight:900,contentHeight:2000)
  var dragged=reading;dragged.offset=120
  let movement=dragged.movement(since:reading)
  check(movement?.from==80 && movement?.to==120,"Stable reading geometry reports actual drag distance")
  check(reading.movement(since:reading)==nil,"Stationary content cannot accumulate reading travel")
  var hiddenHeader=dragged;hiddenHeader.offset=28;hiddenHeader.topInset=0;hiddenHeader.viewportHeight=992
  check(hiddenHeader.movement(since:dragged)==nil,"Hiding the header cannot be mistaken for a reverse reading gesture")
  var changedTop=dragged;changedTop.topInset+=20
  var changedBottom=dragged;changedBottom.bottomInset+=20
  var changedViewport=dragged;changedViewport.viewportHeight+=20
  check(changedTop.movement(since:reading)==nil && changedBottom.movement(since:reading)==nil && changedViewport.movement(since:reading)==nil,"Inset or viewport changes suppress gesture travel independently")
  var grownContent=dragged;grownContent.contentHeight+=60
  check(grownContent.movement(since:reading)==nil,"New content cannot manufacture reading travel")
  var subpixel=dragged;subpixel.topInset+=0.25;subpixel.bottomInset+=0.25;subpixel.viewportHeight+=0.25;subpixel.contentHeight+=0.25
  check(subpixel.movement(since:reading)?.to==120,"Subpixel layout noise within half a point preserves a real drag")
  var topPull=reading;topPull.offset = -30
  var topReturn=reading;topReturn.offset = -5
  check(topReturn.movement(since:topPull)==nil && topPull.movement(since:topReturn)==nil,"Top rubber band pull and return do not count as reading movement")
  let maxScroll=2000.0+92+116-900
  var bottomPull=reading;bottomPull.offset=maxScroll+40
  var bottomReturn=reading;bottomReturn.offset=maxScroll+5
  check(bottomReturn.movement(since:bottomPull)==nil && bottomPull.movement(since:bottomReturn)==nil,"Bottom rubber band pull and return do not count as reading movement")
  var approachingBottom=reading;approachingBottom.offset=maxScroll-12
  let clamped=bottomPull.movement(since:approachingBottom)
  check(clamped?.from==maxScroll-12 && clamped?.to==maxScroll,"A drag crossing the bottom counts only its actual scrollable distance")
  var shortContent=reading;shortContent.contentHeight=200;shortContent.offset = -20
  var shortRebound=shortContent;shortRebound.offset=40
  check(shortRebound.movement(since:shortContent)==nil,"Short content cannot create reading travel through bounce")
  let invalidValues:[Double]=[.nan,.infinity,-.infinity]
  let geometryFields:[WritableKeyPath<ReadingScrollMetrics,Double>]=[\.offset,\.topInset,\.bottomInset,\.viewportHeight,\.contentHeight]
  check(invalidValues.allSatisfy{value in geometryFields.allSatisfy{field in var invalid=reading;invalid[keyPath:field]=value;return invalid.movement(since:reading)==nil && reading.movement(since:invalid)==nil}},"Every nonfinite geometry field is rejected in current and previous samples")
  var overflow=reading;overflow.contentHeight = .greatestFiniteMagnitude;overflow.topInset = .greatestFiniteMagnitude
  let overflowPrior=overflow;overflow.offset=120
  check(overflow.movement(since:overflowPrior)==nil,"Nonfinite computed scroll ranges cannot become gesture movement")
  var resetDock=DockPolicy();resetDock.move(from:80,to:120);resetDock.resetTravel()
  check(resetDock.collapsed && resetDock.travel==0 && resetDock.direction==0,"Resetting layout travel preserves hidden capture controls")
  resetDock.move(from:120,to:110)
  check(resetDock.collapsed,"A fresh reverse gesture below threshold keeps capture controls hidden")
  resetDock.move(from:110,to:104)
  check(!resetDock.collapsed,"A genuine reverse gesture restores controls after a travel reset")
  var interruptedDock=DockPolicy();interruptedDock.move(from:80,to:100);interruptedDock.resetTravel();interruptedDock.move(from:100,to:115)
  check(!interruptedDock.collapsed && interruptedDock.travel==15,"Layout changes discard earlier partial collapse distance")
  var heldDock = DockPolicy()
  heldDock.holdsPosition = true
  heldDock.move(from: 100, to: 160)
  check(!heldDock.collapsed, "Inertial reading cannot move a held side microphone")
  heldDock.holdsPosition = false
  heldDock.move(from: 100, to: 160)
  heldDock.holdsPosition = true
  heldDock.restore()
  check(heldDock.collapsed, "Delayed restore cannot move a held center microphone")
  heldDock.holdsPosition = false
  heldDock.restore()
  check(!heldDock.collapsed, "Finishing recording restores normal dock behavior")
  check(CaptureDraft.merge(existing:"已写好的想法",capture:"新语音")=="已写好的想法\n新语音","Saving voice merges with the existing conversation draft")
  check(RecordSwipeDirection.prioritizesRow(x: 120, y: 10, revealed: false),
    "A deliberate rightward swipe opens the native leading Reference action")
  check(!RecordSwipeDirection.prioritizesRow(x: -120, y: 10, revealed: false),
    "A closed card releases leftward motion to conversation paging")
  check(RecordSwipeDirection.prioritizesRow(x: 120, y: 10, revealed: true),
    "An already revealed action retains a continued leading swipe")
  check(RecordSwipeDirection.prioritizesRow(x: -120, y: 10, revealed: true),
    "An already revealed action retains its reverse closing swipe")
  check(!RecordSwipeDirection.prioritizesRow(x: 30, y: 120, revealed: true),
    "Vertical and diagonal reading gestures remain with the list")
  check(!RecordSwipeDirection.prioritizesRow(x: -120, y: 100, revealed: false),
    "A diagonal opening motion cannot steal vertical reading")
  check(!RecordSwipeDirection.prioritizesRow(x: 0, y: 0, revealed: true),
    "A revealed row cannot claim stationary motion")
  check(!RecordSwipeDirection.prioritizesRow(x: -.infinity, y: 0, revealed: false)
      && !RecordSwipeDirection.prioritizesRow(x: -100, y: .nan, revealed: true),
    "Nonfinite direction cannot claim either row state")
  check(RecordSwipeDirection.prioritizesRow(x: 120, y: 5, revealed: false)
      && !RecordSwipeDirection.prioritizesRow(x: -120, y: 5, revealed: false),
    "A direction decision cannot manufacture reveal state for the next native touch")
  check(RecordSwipeDirection.prioritizesRow(x: -120, y: 5, revealed: true)
      && !RecordSwipeDirection.prioritizesRow(x: -120, y: 5, revealed: false),
    "A native close resamples the next touch rather than retaining reveal priority")
  check(RecordSwipeDirection.prioritizesRow(x: -120, y: 10, revealed: false, rightToLeft: true)
      && !RecordSwipeDirection.prioritizesRow(x: 120, y: 10, revealed: false, rightToLeft: true),
    "RTL mirrors native leading Reference instead of keeping a contradictory physical direction")
  check(RecordSwipeDirection.prioritizesRow(x: -120, y: 10, revealed: true, rightToLeft: true)
      && RecordSwipeDirection.prioritizesRow(x: 120, y: 10, revealed: true, rightToLeft: true),
    "An RTL revealed action retains both closing and continuing horizontal motion")
  check(!RecordSwipeDirection.prioritizesRow(x: 120, y: 100, revealed: true, rightToLeft: true),
    "RTL revealed actions still yield diagonal reading")
  var editIntent = RecordEditIntent()
  check(editIntent.mayEdit(at: 10), "A resting card accepts deliberate double tap")
  editIntent.scrollActivity(true, at: 10)
  check(!editIntent.mayEdit(at: 11), "Fast scrolling cannot open an editor from incidental taps")
  editIntent.scrollActivity(false, at: 12)
  check(!editIntent.mayEdit(at: 12.1) && editIntent.mayEdit(at: 12.3), "A short settling interval separates momentum stopping from editing")
  check(!editIntent.mayEdit(at: .nan), "Invalid gesture times cannot authorize an editor")
  var paging = RecordPagingPolicy()
  check(!paging.request(cursor: "a", loading: false, offset: 0, previousOffset: 0, viewport: 700, content: 1400, bottomInset: 0), "Opening a feed never prefetches an earlier page")
  check(paging.request(cursor: "a", loading: false, offset: 750, previousOffset: 700, viewport: 700, content: 1800, bottomInset: 88), "Downward travel near the end requests one page")
  check(!paging.request(cursor: "a", loading: false, offset: 800, previousOffset: 750, viewport: 700, content: 1800, bottomInset: 88), "A cursor cannot cascade through row remounts")
  check(!paging.request(cursor: "b", loading: false, offset: 800, previousOffset: 850, viewport: 700, content: 1800, bottomInset: 88), "Upward reading does not load more")
  var swipe = ChatSwipeReplyState()
  func move(_ travel: Double, _ phase: ChatSwipePhase = .changed, context: String = "owner-a|message-a", eligible: Bool = true) -> Bool {
    swipe.update(travel: travel, phase: phase, context: context, canReply: eligible)
  }
  check(!move(0, .began) && !move(40) && swipe.timeOpacity == 1 && swipe.replyOpacity == 0,
    "A short chat drag reveals time before offering Reply")
  check(!move(72) && swipe.replyOpacity > 0 && !swipe.armed,
    "Continuing a chat drag discovers Reply without preparing it early")
  check(!move(112) && swipe.armed, "Crossing the full chat threshold only prepares Reply")
  check(!move(100) && swipe.armed, "Small touch jitter does not repeatedly disarm a prepared reply")
  check(!move(95) && !swipe.armed, "Retreating below the preparation range cancels Reply")
  check(!move(95, .ended), "A reversed chat drag cannot quote on release")
  _ = move(0, .began); _ = move(130)
  check(move(130, .ended) && swipe.travel == 0 && !swipe.armed,
    "Normal full release consumes one reply and restores the bubble")
  check(!move(130, .ended) && !move(140), "Duplicate end and late change cannot reply twice")
  _ = move(0, .began); _ = move(130)
  check(!move(0, .ended), "The final release position can disarm an earlier prepared reply")
  _ = move(0, .began)
  check(move(120, .ended), "The final release position can prepare Reply without a preceding change callback")
  _ = move(0, .began); _ = move(130)
  check(!move(130, .cancelled) && !move(130, .ended) && swipe.travel == 0,
    "System cancellation never commits even after full preparation")
  _ = move(0, .began); _ = move(130); swipe.reset()
  check(!move(130, .ended), "Inactivation or row detach clears a prepared sequence")
  _ = move(0, .began); _ = move(130)
  check(!move(130, .ended, context: "owner-b|message-a") && swipe.travel == 0,
    "A changed account cancels rather than retargeting a gesture")
  _ = move(0, .began); _ = move(130)
  check(!move(130, .ended, context: "owner-a|message-b"), "Row reuse cannot quote the replacement message")
  _ = move(0, .began, eligible: false); _ = move(150, eligible: false)
  check(!swipe.armed && !move(150, .ended, eligible: false), "Pending and streaming messages cannot prepare or commit Reply")
  _ = move(0, .began); _ = move(150)
  check(!move(150, .ended, eligible: false), "Losing reply eligibility before release cancels the prepared action")
  _ = move(0, .began); _ = move(150); _ = move(-20)
  check(!swipe.armed && swipe.travel == 0 && !move(-20, .ended), "Returning past the origin disarms without translating the bubble right")
  for invalid in [Double.nan, .infinity, -.infinity] {
    _ = move(0, .began); _ = move(130)
    check(!move(invalid, .ended) && swipe.offset.isFinite && swipe.travel == 0,
      "Nonfinite chat travel cannot commit or poison presentation")
  }
  _ = move(0, .began); _ = move(1_000_000)
  check(swipe.offset.isFinite && swipe.offset <= 128 && swipe.offset > 0,
    "Extreme chat travel remains visually bounded")
  print("\(checks) checks, \(failures) failures")
  if failures>0{exit(1)}
 }
}
