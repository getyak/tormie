import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

private struct VoiceWaveformsEnabled: EnvironmentKey { static let defaultValue = false }
private struct SharedVoiceJobsEnabled: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
  var voiceWaveformsEnabled: Bool {
    get { self[VoiceWaveformsEnabled.self] }
    set { self[VoiceWaveformsEnabled.self] = newValue }
  }
  var sharedVoiceJobsEnabled: Bool {
    get { self[SharedVoiceJobsEnabled.self] }
    set { self[SharedVoiceJobsEnabled.self] = newValue }
  }
}

extension VoiceWaveform {
  /// Bound local review work even for an hour-long AAC original. Each bin
  /// samples a short span of the file, without uploading or rewriting it.
  nonisolated static func readLocalPreview(_ url: URL) throws -> VoiceWaveform? {
    let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
    let format = file.processingFormat
    let frames = file.length
    guard frames > 0, format.sampleRate > 0, format.channelCount > 0,
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024),
      let samples = buffer.floatChannelData?[0] else { return nil }
    let count = Int(min(120, frames))
    var peaks: [Double] = [], rms: [Double] = []
    for index in 0..<count {
      try Task.checkCancellation()
      let start = frames * Int64(index) / Int64(count)
      let end = frames * Int64(index + 1) / Int64(count)
      let width = min(Int64(buffer.frameCapacity), end - start)
      file.framePosition = start + (end - start - width) / 2
      try file.read(into: buffer, frameCount: AVAudioFrameCount(width))
      let length = Int(buffer.frameLength)
      var peak = 0.0, energy = 0.0
      for frame in 0..<length {
        let value = Double(samples[frame])
        peak = max(peak, abs(value))
        energy += value * value
      }
      peaks.append(min(1, peak))
      rms.append(length == 0 ? 0 : min(1, (energy / Double(length)).squareRoot()))
    }
    let duration = Double(frames) / format.sampleRate
    return VoiceWaveform(schemaVersion: 1, status: "complete", durationSeconds: duration,
      startSeconds: 0, endSeconds: duration, peaks: peaks, rms: rms)
  }
}

/// Each AVFoundation request reads bounded authenticated HTTP ranges. The
/// synthetic asset URL never contains a bearer token or a service address.
@MainActor final class AuthenticatedVoiceStream: NSObject, AVAssetResourceLoaderDelegate {
  let client: ServiceClient
  let source: ServiceAsset
  let owner: WorkspaceIdentity
  private var tasks: [ObjectIdentifier: Task<Void, Never>] = [:]
  private var length: Int64?
  init(client: ServiceClient, source: ServiceAsset, owner: WorkspaceIdentity) {
    self.client = client; self.source = source; self.owner = owner
  }
  func playerItem() -> AVPlayerItem {
    let url = URL(string: "tormie-audio://original/" + source.id)!
    let asset = AVURLAsset(url: url)
    asset.resourceLoader.setDelegate(self, queue: .main)
    let item = AVPlayerItem(asset: asset)
    item.preferredForwardBufferDuration = 5
    return item
  }
  func cancel() { tasks.values.forEach { $0.cancel() }; tasks = [:] }
  nonisolated func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
    MainActor.assumeIsolated { load(request) }
    return true
  }
  nonisolated func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
    didCancel request: AVAssetResourceLoadingRequest) {
    MainActor.assumeIsolated { tasks.removeValue(forKey: ObjectIdentifier(request))?.cancel() }
  }
  private func load(_ request: AVAssetResourceLoadingRequest) {
    let key = ObjectIdentifier(request)
    tasks[key] = Task { [weak self] in
      guard let self else { return }
      defer { tasks.removeValue(forKey: key) }
      do {
        if length == nil { length = try await client.audioRange(asset: source, owner: owner, start: 0, end: 0).totalBytes }
        try Task.checkCancellation()
        guard let length else { throw WorkspaceError.invalidResponse }
        if let info = request.contentInformationRequest {
          info.contentLength = length
          info.contentType = UTType(mimeType: source.mimeType ?? "audio/mp4")?.identifier
          info.isByteRangeAccessSupported = true
        }
        if let data = request.dataRequest {
          var offset = max(data.requestedOffset, data.currentOffset)
          let requestedEnd = data.requestsAllDataToEndOfResource ? length : min(length, data.requestedOffset + Int64(data.requestedLength))
          while offset < requestedEnd {
            try Task.checkCancellation()
            let end = min(requestedEnd - 1, offset + 131_071)
            let part = try await client.audioRange(asset: source, owner: owner, start: offset, end: end)
            try Task.checkCancellation()
            guard !request.isCancelled, part.totalBytes == length else { throw CancellationError() }
            data.respond(with: part.data); offset += Int64(part.data.count)
          }
        }
        if !request.isCancelled { request.finishLoading() }
      } catch {
        if !request.isCancelled { request.finishLoading(with: error) }
      }
    }
  }
}

actor VoiceWaveformCache {
  static let shared = VoiceWaveformCache()
  private var entries: [String: VoiceWaveform] = [:]
  private var order: [String] = []
  func value(key: String) -> VoiceWaveform? { entries[key] }
  func put(_ value: VoiceWaveform, key: String) {
    guard value.status == "complete" else { return }
    order.removeAll { $0 == key }; order.append(key); entries[key] = value
    while order.count > 96 { entries.removeValue(forKey: order.removeFirst()) }
  }
}

/// Keep the time under the finger fixed as the full track becomes a 30-second window.
struct VoiceDetailWindow: Equatable {
  let origin: CGPoint
  let width: CGFloat
  let start: Double
  var end: Double { start + 30 }
  init(origin: CGPoint, width: CGFloat, duration: Double) {
    self.origin = origin
    self.width = max(1, width)
    start = min(1, max(0, origin.x / self.width)) * (duration - 30)
  }
  func seconds(at point: CGPoint) -> Double {
    start + min(1, max(0, point.x / width)) * 30
  }
  func shouldCancel(at point: CGPoint) -> Bool {
    let vertical = abs(point.y - origin.y)
    return vertical > 44 || (vertical > 10 && vertical > abs(point.x - origin.x))
  }
  func shouldCommit(at point: CGPoint) -> Bool {
    !shouldCancel(at: point) && abs(point.x - origin.x) >= 4
  }
}

struct VoiceWaveformSeek: UIViewRepresentable {
  let waveform: VoiceWaveform?
  let duration: Double
  let position: Double
  let start: Double
  let end: Double
  var compact = false
  var advancing = false
  var playbackTime: (() -> Double?)? = nil
  var seekLabel: String = ""
  var positionFormat: String
  var onPreview: (Double?) -> Void
  var onCommit: (Double) -> Void
  var onDetail: ((VoiceDetailWindow?) -> Void)?
  func makeUIView(context: Context) -> VoiceWaveformControl { VoiceWaveformControl() }
  func updateUIView(_ view: VoiceWaveformControl, context: Context) {
    view.seekLabel = seekLabel
    view.positionFormat = positionFormat
    view.onDetail = onDetail
    view.configure(waveform: waveform, duration: duration, position: position, start: start, end: end,
      compact: compact, advancing: advancing, playbackTime: playbackTime)
    view.onPreview = onPreview; view.onCommit = onCommit
  }
  static func dismantleUIView(_ view: VoiceWaveformControl, coordinator: ()) { view.tearDown() }
}

/// The run loop retains this proxy, which never retains the control or player.
@MainActor private final class VoicePlayheadTarget: NSObject {
  weak var control: VoiceWaveformControl?
  init(_ control: VoiceWaveformControl) { self.control = control }
  @objc func step(_ link: CADisplayLink) {
    guard let control else { link.invalidate(); return }
    control.advancePlayhead()
  }
}

/// The waveform owns horizontal intent only. Vertical pans fail before they
/// recognize; ancestor paging and row actions wait for this local decision.
final class VoiceWaveformControl: UIView, UIGestureRecognizerDelegate {
  private var waveform: VoiceWaveform?
  private var duration = 0.0
  private var position = 0.0
  private var start = 0.0
  private var end = 0.0
  private var compact = false
  private var pendingPosition: Double?
  private let unplayed = CAShapeLayer()
  private let played = CAShapeLayer()
  private let playedMask = CALayer()
  private let playhead = CALayer()
  private var previousSize = CGSize.zero
  private var pan: UIPanGestureRecognizer!
  private var hold: UILongPressGestureRecognizer!
  private var detail: VoiceDetailWindow?
  private var advancing = false
  private var playbackTime: (() -> Double?)?
  private var displayLink: CADisplayLink?
  var onPreview: ((Double?) -> Void)?
  var onCommit: ((Double) -> Void)?
  var onDetail: ((VoiceDetailWindow?) -> Void)?
  var positionFormat = ""
  var seekLabel = "" { didSet { accessibilityLabel = seekLabel.isEmpty ? "Playback position" : seekLabel } }
  override init(frame: CGRect) {
    super.init(frame: frame)
    isAccessibilityElement = true; accessibilityTraits = [.adjustable]
    accessibilityLabel = "Playback position"; accessibilityIdentifier = "voice-seek"
    isOpaque = false
    layer.addSublayer(unplayed); layer.addSublayer(played); played.mask = playedMask
    layer.addSublayer(playhead); playhead.cornerRadius = 1
    pan = UIPanGestureRecognizer(target: self, action: #selector(drag(_:)))
    pan.delegate = self; addGestureRecognizer(pan)
    hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
    hold.minimumPressDuration = 0.35
    hold.allowableMovement = 8
    hold.delegate = self
    addGestureRecognizer(hold)
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
    // A pan wins once it moves. Do not hold stationary taps behind
    // failure dependencies on a disabled detail gesture or the list pan.
    tap.delegate = self; addGestureRecognizer(tap)
    addGestureRecognizer(UIHoverGestureRecognizer(target: self, action: #selector(hovered(_:))))
    registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) { (view: VoiceWaveformControl, _: UITraitCollection) in view.rebuild() }
  }
  required init?(coder: NSCoder) { nil }
  func configure(waveform: VoiceWaveform?, duration: Double, position: Double, start: Double, end: Double,
    compact: Bool, advancing: Bool, playbackTime: (() -> Double?)?) {
    let changed = self.waveform != waveform || self.start != start || self.end != end || self.compact != compact
    self.compact = compact
    self.waveform = waveform; self.duration = duration; self.position = position; self.start = start; self.end = end
    self.advancing = advancing; self.playbackTime = playbackTime
    if advancing, let seconds = playbackTime?(), seconds.isFinite { self.position = min(duration, max(0, seconds)) }
    isUserInteractionEnabled = duration > 0
    let allowsDetail = duration > 90 && onDetail != nil
    if hold.isEnabled != allowsDetail { hold.isEnabled = allowsDetail }
    if changed { rebuild() }
    updatePosition()
    reconcilePlayheadUpdates()
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    if previousSize != bounds.size { previousSize = bounds.size; rebuild() }
    updatePosition()
    reconcilePlayheadUpdates()
  }
  override func didMoveToWindow() { super.didMoveToWindow(); reconcilePlayheadUpdates() }
  override func didMoveToSuperview() { super.didMoveToSuperview(); reconcilePlayheadUpdates() }
  func tearDown() {
    onPreview = nil; onCommit = nil; onDetail = nil
    hold.isEnabled = false
    advancing = false; playbackTime = nil; stopPlayheadUpdates()
  }
  private var canAdvancePlayhead: Bool {
    guard advancing, pendingPosition == nil, duration > 0, let window,
      window.windowScene?.activationState == .foregroundActive,
      bounds.width > 0, bounds.height > 0, convert(bounds, to: window).intersects(window.bounds) else { return false }
    var ancestor: UIView? = self
    while let view = ancestor {
      if view.isHidden || view.alpha <= 0.001 { return false }
      ancestor = view.superview
    }
    return true
  }
  private func reconcilePlayheadUpdates() {
    guard canAdvancePlayhead else { stopPlayheadUpdates(); return }
    guard displayLink == nil else { return }
    let link = CADisplayLink(target: VoicePlayheadTarget(self), selector: #selector(VoicePlayheadTarget.step(_:)))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 20, maximum: 30, preferred: 30)
    displayLink = link; link.add(to: .main, forMode: .common)
  }
  private func stopPlayheadUpdates() {
    displayLink?.invalidate(); displayLink = nil
  }
  fileprivate func advancePlayhead() {
    guard canAdvancePlayhead, let seconds = playbackTime?(), seconds.isFinite else { stopPlayheadUpdates(); return }
    position = min(duration, max(0, seconds))
    updatePosition(updatesAccessibility: false)
  }
  private func rebuild() {
    let path = UIBezierPath()
    let peaks = waveform?.status == "complete" ? waveform?.peaks ?? [] : []
    if !peaks.isEmpty {
      let step = bounds.width / CGFloat(peaks.count)
      for (index, amplitude) in peaks.enumerated() {
        let height = max(1, CGFloat(amplitude) * (compact ? 14 : 22))
        path.append(UIBezierPath(roundedRect: CGRect(x: CGFloat(index) * step, y: (bounds.height - height) / 2,
          width: max(0.5, min(2, step * 0.65)), height: height), cornerRadius: 1))
      }
    } else {
      // An unavailable envelope has one honest position track, never fake peaks.
      let thickness: CGFloat = compact ? 1.5 : 2
      path.append(UIBezierPath(roundedRect: CGRect(x: 0, y: bounds.midY - thickness / 2, width: bounds.width, height: thickness), cornerRadius: thickness / 2))
    }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    unplayed.path = path.cgPath; played.path = path.cgPath
    let highContrast = traitCollection.accessibilityContrast == .high
    unplayed.fillColor = UIColor.secondaryLabel.resolvedColor(with: traitCollection)
      .withAlphaComponent(highContrast ? 0.9 : 0.6).cgColor
    played.fillColor = UIColor(liveVoiceTint).resolvedColor(with: traitCollection).cgColor
    playedMask.backgroundColor = UIColor.black.cgColor
    playhead.backgroundColor = compact ? played.fillColor : UIColor.label.resolvedColor(with: traitCollection).cgColor
    if compact && peaks.isEmpty && detail == nil {
      playhead.bounds.size = CGSize(width: 6, height: 6)
      playhead.cornerRadius = 3
    } else {
      playhead.bounds.size = CGSize(width: 2, height: compact && detail == nil ? 16 : 24)
      playhead.cornerRadius = 1
    }
    CATransaction.commit()
  }
  private func updatePosition(updatesAccessibility: Bool = true) {
    let value = pendingPosition ?? position
    let fraction = end > start ? min(1, max(0, (value - start) / (end - start))) : 0
    CATransaction.begin(); CATransaction.setDisableActions(true)
    playedMask.frame = CGRect(x: 0, y: 0, width: bounds.width * fraction, height: bounds.height)
    let inset = playhead.bounds.width / 2
    playhead.position = CGPoint(x: max(inset, min(bounds.width - inset, bounds.width * fraction)), y: bounds.midY)
    CATransaction.commit()
    if updatesAccessibility {
      // Match the visible total for AAC durations just below a whole second.
      let total = duration > 0 ? max(1, Int(duration.rounded())) : 0
      let current = value >= duration ? total : Int(value)
      let spoken = positionFormat.replacingOccurrences(of: "{current}", with: String(current))
        .replacingOccurrences(of: "{total}", with: String(total))
      if accessibilityValue != spoken { accessibilityValue = spoken }
    }
  }
  private func seconds(at point: CGPoint) -> Double {
    start + min(1, max(0, Double(point.x / max(1, bounds.width)))) * max(0, end - start)
  }
  @objc private func tapped(_ gesture: UITapGestureRecognizer) {
    guard gesture.state == .ended else { return }
    becomeFirstResponder(); onCommit?(seconds(at: gesture.location(in: self)))
  }
  @objc private func hovered(_ gesture: UIHoverGestureRecognizer) {
    guard detail == nil else { return }
    switch gesture.state {
    case .began, .changed: pendingPosition = seconds(at: gesture.location(in: self)); onPreview?(pendingPosition)
    default: pendingPosition = nil; onPreview?(nil)
    }
    updatePosition()
    reconcilePlayheadUpdates()
  }
  @objc private func held(_ gesture: UILongPressGestureRecognizer) {
    let point = gesture.location(in: self)
    if gesture.state == .began {
      guard duration > 90, let onDetail else { return }
      detail = VoiceDetailWindow(origin: point, width: bounds.width, duration: duration)
      onDetail(detail)
      UISelectionFeedbackGenerator().selectionChanged()
    }
    guard let window = detail else { return }
    if (gesture.state == .began || gesture.state == .changed) && !window.shouldCancel(at: point) {
      pendingPosition = window.seconds(at: point)
      onPreview?(pendingPosition)
    } else {
      detail = nil
      pendingPosition = nil
      onDetail?(nil)
      if gesture.state == .ended && window.shouldCommit(at: point) {
        onCommit?(window.seconds(at: point))
      }
    }
    updatePosition()
    reconcilePlayheadUpdates()
  }
  @objc private func drag(_ gesture: UIPanGestureRecognizer) {
    switch gesture.state {
    case .began, .changed:
      pendingPosition = seconds(at: gesture.location(in: self)); updatePosition(); onPreview?(pendingPosition)
      reconcilePlayheadUpdates()
    case .ended:
      let value = seconds(at: gesture.location(in: self)); pendingPosition = nil; onPreview?(nil); onCommit?(value)
      reconcilePlayheadUpdates()
    case .cancelled, .failed:
      pendingPosition = nil; updatePosition(); onPreview?(nil)
      reconcilePlayheadUpdates()
    default: break
    }
  }
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === pan else { return duration > 0 }
    let velocity = pan.velocity(in: self)
    return duration > 0 && abs(velocity.x) > abs(velocity.y) * 1.15
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
    gestureRecognizer is UITapGestureRecognizer && other === hold && hold.isEnabled
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === pan, other is UIPanGestureRecognizer, let view = other.view else { return false }
    return isDescendant(of: view) && view !== self
  }
  override func accessibilityIncrement() { onCommit?(min(duration, position + 5)) }
  override func accessibilityDecrement() { onCommit?(max(0, position - 5)) }
  override var canBecomeFirstResponder: Bool { true }
  override var keyCommands: [UIKeyCommand]? {
    [UIKeyCommand(input: UIKeyCommand.inputLeftArrow, modifierFlags: [], action: #selector(backward)),
     UIKeyCommand(input: UIKeyCommand.inputRightArrow, modifierFlags: [], action: #selector(forward))]
  }
  @objc private func backward() { accessibilityDecrement() }
  @objc private func forward() { accessibilityIncrement() }
}
