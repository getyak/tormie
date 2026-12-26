import AppKit
import WebKit

// Store the center relative to the usable display, never to the global desktop.
// A disconnected display gets a temporary fallback without overwriting its position.
struct CaptureAnchor: Codable, Equatable {
    var display: UInt32?
    var x: CGFloat = 1
    var y: CGFloat = 0.52

    func frame(size: NSSize, in bounds: NSRect) -> NSRect {
        let area = bounds.insetBy(dx: 6, dy: 6)
        let w = min(size.width, area.width), h = min(size.height, area.height)
        let left = min(max(bounds.minX + bounds.width * x - w / 2, area.minX), area.maxX - w)
        let bottom = min(max(bounds.minY + bounds.height * y - h / 2, area.minY), area.maxY - h)
        return NSRect(x: left.rounded(), y: bottom.rounded(), width: w, height: h)
    }

    mutating func place(_ rect: NSRect, on id: UInt32?, in bounds: NSRect) {
        display = id
        x = rect.minX < bounds.minX + 24 ? 0 : rect.maxX > bounds.maxX - 24 ? 1 : (rect.midX - bounds.minX) / bounds.width
        y = min(1, max(0, (rect.midY - bounds.minY) / bounds.height))
    }
}

// A click on Finish or Cancel, navigation, a link or a field should act on the
// first click instead of only activating Tormie, including while it floats above
// another app. Nonactivating capture panels keep the same behavior.
final class WorkspaceWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class ReceiptBadge: NSImageView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

private final class CaptureButton: NSButton {
    var drag: ((NSRect, Bool) -> Void)?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) {
        guard let window, let drag else { super.mouseDown(with: event); return }
        let origin = window.convertPoint(toScreen: event.locationInWindow)
        let initial = window.frame
        var moved = false
        highlight(true)
        defer { highlight(false) }
        while let next = window.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]) {
            let point = window.convertPoint(toScreen: next.locationInWindow)
            let dx = point.x - origin.x, dy = point.y - origin.y
            if !moved && hypot(dx, dy) >= 4 { moved = true; highlight(false) }
            let end = next.type == .leftMouseUp
            if moved { drag(initial.offsetBy(dx: dx, dy: dy), end) }
            if end {
                if !moved && bounds.contains(convert(next.locationInWindow, from: nil)) { performClick(nil) }
                break
            }
        }
    }
}

final class FloatingCapture: NSObject {
    enum Mode: String, CaseIterable {
        case both = "Voice and Text", voice = "Voice Only", text = "Text Only"
    }
    private enum Key {
        static let enabled = "FloatingCapture.enabled"
        static let mode = "FloatingCapture.mode"
        static let anchor = "FloatingCapture.anchor"
    }
    private let defaults: UserDefaults
    private var anchor: CaptureAnchor
    private var mode: Mode
    private var enabled: Bool
    private var temporarilyHidden = false
    private var available = false
    private let menu = NSMenu(title: "Floating Capture")
    private(set) var panel: NSPanel?
    var onCapture: ((MacShortcut) -> Void)?

    init(defaults: UserDefaults) {
        self.defaults = defaults
        enabled = defaults.bool(forKey: Key.enabled)
        mode = Mode(rawValue: defaults.string(forKey: Key.mode) ?? "") ?? .both
        anchor = defaults.data(forKey: Key.anchor).flatMap { try? JSONDecoder().decode(CaptureAnchor.self, from: $0) } ?? CaptureAnchor()
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(layout), name: NSApplication.didChangeScreenParametersNotification, object: nil)
        rebuildMenu()
    }

    func install(in view: NSMenu) {
        let item = view.addItem(withTitle: menu.title, action: nil, keyEquivalent: "")
        item.submenu = menu
    }

    func setAvailable(_ value: Bool) {
        guard available != value else { return }
        available = value
        refresh()
    }

    private func rebuildMenu() {
        menu.removeAllItems()
        func add(_ name: String, _ selector: Selector, checked: Bool = false) {
            let item = menu.addItem(withTitle: name, action: selector, keyEquivalent: "")
            item.target = self
            item.state = checked ? .on : .off
        }
        if !enabled || temporarilyHidden {
            add("Show Floating Capture", #selector(show))
            menu.addItem(.separator())
        }
        for choice in Mode.allCases { add(choice.rawValue, #selector(choose(_:)), checked: choice == mode) }
        menu.addItem(.separator())
        add("Reset Position", #selector(reset))
        if enabled {
            if !temporarilyHidden { add("Hide Until Next Launch", #selector(hide)) }
            add("Turn Off Floating Capture", #selector(disable))
        }
    }

    @objc private func choose(_ item: NSMenuItem) {
        guard let choice = Mode(rawValue: item.title) else { return }
        mode = choice
        defaults.set(choice.rawValue, forKey: Key.mode)
        setEnabled(true)
    }

    private func setEnabled(_ value: Bool) {
        enabled = value
        temporarilyHidden = false
        defaults.set(enabled, forKey: Key.enabled)
        rebuildMenu()
        refresh()
    }

    @objc func show() { setEnabled(true) }

    func confirmSave() {
        guard let panel, panel.isVisible, let button = panel.contentView?.subviews.first as? NSButton else { return }
        // Keep both input targets recognizable and usable during the receipt.
        let badge = ReceiptBadge(frame: NSRect(x: 19, y: 0, width: 15, height: 15))
        badge.image = NSImage(systemSymbolName: "checkmark.circle.fill", accessibilityDescription: "Saved on this Mac")
        badge.contentTintColor = .systemGreen
        badge.wantsLayer = true
        badge.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        badge.layer?.cornerRadius = 7.5
        button.addSubview(badge)
        NSAccessibility.post(element: panel, notification: .announcementRequested, userInfo: [.announcement: "Saved on this Mac"])
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.85) { [weak badge] in badge?.removeFromSuperview() }
    }

    @objc private func hide() { temporarilyHidden = true; rebuildMenu(); refresh() }
    @objc private func disable() { setEnabled(false) }
    @objc private func reset() {
        anchor = CaptureAnchor()
        defaults.removeObject(forKey: Key.anchor)
        layout()
    }

    private func refresh() {
        guard enabled, available, !temporarilyHidden else { panel?.orderOut(nil); return }
        let bar = panel ?? makePanel()
        panel = bar
        let surface = NSVisualEffectView()
        surface.material = .popover
        surface.blendingMode = .behindWindow
        surface.state = .active
        surface.wantsLayer = true
        surface.layer?.cornerRadius = 22
        surface.layer?.cornerCurve = .continuous
        surface.layer?.masksToBounds = true
        var buttons: [CaptureButton] = []
        func add(_ symbol: String, _ label: String, _ action: Selector) {
            let button = CaptureButton()
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
            button.setAccessibilityLabel(label)
            button.toolTip = label
            button.imagePosition = .imageOnly
            button.contentTintColor = .labelColor
            button.isBordered = false
            button.target = self
            button.action = action
            button.menu = menu
            button.drag = { [weak self] rect, end in self?.move(rect, end: end) }
            buttons.append(button)
            surface.addSubview(button)
        }
        if mode != .text {
            add("mic.fill", "Record Voice Note", #selector(voice))
            let mic = buttons[0]
            mic.wantsLayer = true
            mic.layer?.backgroundColor = NSColor(srgbRed: 0.19, green: 0.36, blue: 0.30, alpha: 1).cgColor
            mic.layer?.cornerRadius = 17
            mic.contentTintColor = .white
        }
        if mode != .voice { add("square.and.pencil", "Quick Note", #selector(text)) }
        add("ellipsis", "Options · Drag to move", #selector(options(_:)))
        let size = NSSize(width: 44, height: 34 * buttons.count + 4)
        surface.frame = NSRect(origin: .zero, size: size)
        bar.setContentSize(size)
        bar.contentView = surface
        for (index, button) in buttons.enumerated() {
            let last = index == buttons.count - 1
            button.frame = NSRect(x: 5, y: last ? 5 : Int(size.height) - 39 - 34 * index, width: 34, height: last ? 28 : 34)
        }
        layout()
        bar.invalidateShadow()
        bar.orderFrontRegardless()
    }

    private func makePanel() -> NSPanel {
        let bar = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        bar.title = "Floating Capture"
        bar.isOpaque = false
        bar.backgroundColor = .clear
        bar.hasShadow = true
        bar.isReleasedWhenClosed = false
        bar.hidesOnDeactivate = false
        bar.isFloatingPanel = true
        bar.level = .floating
        bar.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .canJoinAllApplications, .ignoresCycle]
        return bar
    }

    @objc private func options(_ sender: NSButton) {
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.maxY), in: sender)
    }
    @objc private func voice() { if available { onCapture?(.voice) } }
    @objc private func text() { if available { onCapture?(.quick) } }

    private func screenID(_ screen: NSScreen) -> UInt32? {
        (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
    }

    func position(_ window: NSWindow) {
        let screens = NSScreen.screens
        guard let screen = screens.first(where: { screenID($0) == anchor.display }) ?? screens.first else { return }
        window.setFrame(anchor.frame(size: window.frame.size, in: screen.visibleFrame), display: true)
    }

    @objc private func layout() {
        if let panel { position(panel) }
    }

    private func move(_ rect: NSRect, end: Bool) {
        panel?.setFrameOrigin(rect.origin)
        guard end, let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? panel?.screen else { return }
        anchor.place(rect, on: screenID(screen), in: screen.visibleFrame)
        defaults.set(try? JSONEncoder().encode(anchor), forKey: Key.anchor)
        layout()
    }
}
