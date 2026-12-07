import Carbon
import Cocoa

struct ShortcutChord: Codable, Equatable {
    let code: UInt16
    let modifiers: UInt32
    let key: String

    static let control = UInt32(controlKey), option = UInt32(optionKey)
    static let shift = UInt32(shiftKey), command = UInt32(cmdKey)
    static let mask = control | option | shift | command

    init(_ code: Int, _ modifiers: UInt32, _ key: String) {
        self.code = UInt16(code)
        self.modifiers = modifiers
        self.key = key
    }

    init?(_ event: NSEvent) {
        let flags: [(NSEvent.ModifierFlags, UInt32)] = [(.control, Self.control), (.option, Self.option),
                                                       (.shift, Self.shift), (.command, Self.command)]
        let modifiers = flags.reduce(UInt32(0)) { $0 | (event.modifierFlags.contains($1.0) ? $1.1 : 0) }
        let key: String
        switch Int(event.keyCode) {
        case kVK_Space: key = "Space"
        case kVK_Return, kVK_ANSI_KeypadEnter: key = "↵"
        default: key = event.charactersIgnoringModifiers?.uppercased() ?? ""
        }
        guard !key.isEmpty, key.count <= 8, !key.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        self.init(Int(event.keyCode), modifiers, key)
    }

    func matches(_ other: Self) -> Bool { code == other.code && modifiers == other.modifiers }

    var symbols: [String] {
        [(Self.control, "⌃"), (Self.option, "⌥"), (Self.shift, "⇧"), (Self.command, "⌘")]
            .compactMap { modifiers & $0.0 == 0 ? nil : $0.1 } + [key]
    }

    var menuModifiers: NSEvent.ModifierFlags {
        let flags: [(UInt32, NSEvent.ModifierFlags)] = [(Self.control, .control), (Self.option, .option),
                                                       (Self.shift, .shift), (Self.command, .command)]
        return flags.reduce([]) { modifiers & $1.0 == 0 ? $0 : $0.union($1.1) }
    }

    var menuKey: String {
        switch key {
        case "Space": return " "
        case "↵": return "\r"
        default: return key.lowercased()
        }
    }
}

enum MacShortcut: String, CaseIterable {
    case quick, voice, new, search, save, edit, sidebar
    var title: String {
        switch self {
        case .quick: return "Quick Note"
        case .voice: return "Record Voice Note"
        case .new: return "New Note"
        case .search: return "Search Notes"
        case .save: return "Save Note"
        case .edit: return "Edit Selected Note"
        case .sidebar: return "Toggle Sidebar"
        }
    }
    var global: Bool { self == .quick || self == .voice }
    var optional: Bool { self == .edit || self == .sidebar }
    var defaultBinding: ShortcutBinding {
        let chord: ShortcutChord
        switch self {
        case .quick: chord = .init(kVK_ANSI_N, ShortcutChord.control | ShortcutChord.shift, "N")
        case .voice: chord = .init(kVK_ANSI_R, ShortcutChord.control | ShortcutChord.shift, "R")
        case .new: chord = .init(kVK_ANSI_N, ShortcutChord.command, "N")
        case .search: chord = .init(kVK_ANSI_K, ShortcutChord.command, "K")
        case .save: chord = .init(kVK_ANSI_S, ShortcutChord.command, "S")
        case .edit: chord = .init(kVK_ANSI_E, ShortcutChord.command | ShortcutChord.shift, "E")
        case .sidebar: chord = .init(kVK_ANSI_S, ShortcutChord.command | ShortcutChord.option, "S")
        }
        return .init(chord: chord, enabled: !optional)
    }
}

struct ShortcutBinding: Codable {
    let chord: ShortcutChord
    let enabled: Bool
}

final class MacShortcuts {
    private let defaults: UserDefaults
    private let key = "KeyboardShortcuts.v1"
    private let signature: OSType = 0x544b4559
    private var handler: EventHandlerRef?
    private var monitor: Any?
    private var registrations: [MacShortcut: (id: UInt32, ref: EventHotKeyRef)] = [:]
    private var nextID: UInt32 = 1
    private var bindings: [String: ShortcutBinding]
    var editing = false
    var canHandleLocal: () -> Bool = { false }
    var onAction: (MacShortcut) -> Void = { _ in }
    var onChord: (ShortcutChord) -> Void = { _ in }
    var onChange: () -> Void = {}
    var onEscape: () -> Bool = { false }

    init(defaults: UserDefaults) {
        self.defaults = defaults
        bindings = defaults.data(forKey: key).flatMap { try? JSONDecoder().decode([String: ShortcutBinding].self, from: $0) } ?? [:]
    }

    deinit {
        if let monitor { NSEvent.removeMonitor(monitor) }
        registrations.values.forEach { UnregisterEventHotKey($0.ref) }
        if let handler { RemoveEventHandler(handler) }
    }

    func start() {
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))
        InstallEventHandler(GetEventDispatcherTarget(), { _, event, context in
            guard let context, let event else { return OSStatus(eventNotHandledErr) }
            let shortcuts = Unmanaged<MacShortcuts>.fromOpaque(context).takeUnretainedValue()
            var id = EventHotKeyID()
            guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                    nil, MemoryLayout<EventHotKeyID>.size, nil, &id) == noErr,
                  id.signature == shortcuts.signature,
                  let action = shortcuts.registrations.first(where: { $0.value.id == id.id })?.key else {
                return OSStatus(eventNotHandledErr)
            }
            // A released chord runs once, even if the user holds the keys.
            if shortcuts.editing && NSApp.isActive { shortcuts.onChord(shortcuts.binding(action).chord) }
            else { shortcuts.onAction(action) }
            return noErr
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), &handler)
        for action in MacShortcut.allCases where action.global {
            let binding = binding(action)
            if binding.enabled, let registration = register(binding.chord) { registrations[action] = registration }
        }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.canHandleLocal() else { return event }
            if Int(event.keyCode) == kVK_Escape, event.modifierFlags.intersection([.command, .shift, .option, .control]).isEmpty,
               self.onEscape() { return nil }
            guard let chord = ShortcutChord(event), chord.modifiers != 0 else { return event }
            if self.editing {
                if !event.isARepeat { self.onChord(chord) }
                return nil
            }
            guard let action = MacShortcut.allCases.first(where: { !$0.global && self.binding($0).enabled && self.binding($0).chord.matches(chord) }) else { return event }
            if !event.isARepeat { self.onAction(action) }
            return nil
        }
    }

    func binding(_ action: MacShortcut) -> ShortcutBinding { bindings[action.rawValue] ?? action.defaultBinding }

    private func register(_ chord: ShortcutChord) -> (UInt32, EventHotKeyRef)? {
        let id = nextID
        nextID &+= 1
        var reference: EventHotKeyRef?
        guard handler != nil,
              RegisterEventHotKey(UInt32(chord.code), chord.modifiers, .init(signature: signature, id: id),
                                  GetEventDispatcherTarget(), 0, &reference) == noErr, let reference else { return nil }
        return (id, reference)
    }

    private func validationError(_ chord: ShortcutChord, for action: MacShortcut) -> String? {
        let mods = chord.modifiers
        let key = chord.key
        guard mods & ~ShortcutChord.mask == 0, chord.code <= 127,
              key.count == 1 && key.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) || key == "Space" else {
            return "Choose a key with a modifier."
        }
        if action.global && (mods.nonzeroBitCount < 2 || mods & (ShortcutChord.control | ShortcutChord.option) == (ShortcutChord.control | ShortcutChord.option)) {
            return "Use two modifiers. Control–Option is reserved for VoiceOver."
        }
        if !action.global && mods & (ShortcutChord.command | ShortcutChord.control) == 0 {
            return "Include Command or Control."
        }
        let command = ShortcutChord.command, control = ShortcutChord.control, shift = ShortcutChord.shift, option = ShortcutChord.option
        if (mods == command && ["A","C","F","H","M","Q","V","W","X","Z",",","Space"].contains(key))
            || (mods == command | shift && ["Z","3","4","5","Space"].contains(key))
            || (mods == control && key == "Space") || (mods == control | option && key == "Space")
            || (mods == command | control && ["Q","Space"].contains(key)) {
            return "macOS or a standard editing command uses that shortcut."
        }
        return nil
    }

    func update(_ action: MacShortcut, to proposed: ShortcutBinding) -> String? {
        if let error = validationError(proposed.chord, for: action) { return error }
        if proposed.enabled,
           let duplicate = MacShortcut.allCases.first(where: { $0 != action && binding($0).enabled && binding($0).chord.matches(proposed.chord) }) {
            return "Already used by \(duplicate.title)."
        }
        if action.global {
            let previous = registrations[action]
            if proposed.enabled {
                if previous == nil || !proposed.chord.matches(binding(action).chord) {
                    // Leave the working key registered until the new one is accepted.
                    guard let next = register(proposed.chord) else { return "This shortcut is unavailable. Choose another combination." }
                    registrations[action] = next
                    if let previous { UnregisterEventHotKey(previous.ref) }
                }
            } else if let previous {
                UnregisterEventHotKey(previous.ref)
                registrations[action] = nil
            }
        }
        bindings[action.rawValue] = proposed
        save()
        return nil
    }

    func reset() {
        registrations.values.forEach { UnregisterEventHotKey($0.ref) }
        registrations.removeAll()
        bindings.removeAll()
        for action in MacShortcut.allCases where action.global {
            if let registration = register(action.defaultBinding.chord) { registrations[action] = registration }
        }
        save()
    }

    private func save() {
        if let data = try? JSONEncoder().encode(bindings) { defaults.set(data, forKey: key) }
        onChange()
    }

    func state() -> [[String: Any]] {
        MacShortcut.allCases.map { action in
            let binding = binding(action)
            return ["id": action.rawValue, "title": action.title, "global": action.global, "optional": action.optional,
                    "enabled": binding.enabled, "active": binding.enabled && (!action.global || registrations[action] != nil),
                    "keys": binding.chord.symbols, "code": Int(binding.chord.code), "modifiers": Int(binding.chord.modifiers),
                    "key": binding.chord.key]
        }
    }
}
