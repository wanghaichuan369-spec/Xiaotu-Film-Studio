import AppKit
import UniformTypeIdentifiers

private let studioName = "洗小土影视工作台"

private enum Room: Int, CaseIterable {
    case sound, study, board, canvas, film, library, atelier, interactive
    var label: String {
        if StudioLocale.english { return ["Sound", "Study", "Boards", "Canvas", "Film", "Library", "Atelier", "Interactive"][rawValue] }
        return ["孙导音效", "学习", "分镜", "画布", "拉片", "本地素材", "Atelier", "互动影游"][rawValue]
    }
    var width: CGFloat {
        if StudioLocale.english { return [85,81,85,88,70,84,82,111][rawValue] }
        return [94,70,70,70,70,94,82,96][rawValue]
    }
    var symbol: String { ["waveform", "book", "rectangle.on.rectangle", "point.3.connected.trianglepath.dotted", "film", "folder.badge.plus", "rectangle.3.group", "gamecontroller"][rawValue] }
    var folder: String { ["Sound", "Study", "Board", "Canvas", "Film", "Library", "Atelier", "Interactive"][rawValue] }
}

private final class Studio: NSObject, NSApplicationDelegate, NSWindowDelegate, NSToolbarDelegate {
    private var window: NSWindow!
    private let container = NSView()
    private var selector: NSSegmentedControl!
    private let roomPicker = NSToolbarItem.Identifier("StudioRooms")
    private var room: Room?
    private var sound: SoundModule?
    private var study: StudyModule?
    private var board: BoardModule?
    private var film: FilmModule?
    private var canvas: CanvasModule?
    private var library: LibraryModule?
    private var atelier: AtelierModule?
    private var atelierMenu: NSMenuItem?
    private var interactive: InteractiveModule?
    private var interactiveMenu: NSMenuItem?
    private var waiting = false
    private var terminating = false
    private var target: Room?
    private var opening: [URL] = []
    private var openPanelRequested = false
    private var roomItems: [NSMenuItem] = []

    private var fileRoom: Room? {
        if let first = opening.first { return first.pathExtension.lowercased() == "suncanvas" ? .canvas : .board }
        return openPanelRequested ? .board : nil
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Runtime.openLibrary = { [weak self] in self?.select(.library) }
        installMenus()
        selector = NSSegmentedControl(labels: Room.allCases.map(\.label), trackingMode: .selectOne, target: self, action: #selector(pickSegment))
        selector.segmentStyle = .rounded
        selector.controlSize = .large
        selector.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        selector.selectedSegmentBezelColor = NSColor(white: 0.33, alpha: 1)
        selector.appearance = NSAppearance(named: .darkAqua)
        selector.setAccessibilityLabel(StudioLocale.text("洗小土影视工作台模块", "Workspaces"))
        for entry in Room.allCases {
            let icon = NSImage(systemSymbolName: entry.symbol, accessibilityDescription: nil)
            selector.setImage(icon, forSegment: entry.rawValue)
            selector.setWidth(entry.width, forSegment: entry.rawValue)
            selector.setToolTip("\(entry.label)　⌘\(entry.rawValue + 1)", forSegment: entry.rawValue)
        }
        let mask: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1340, height: 830), styleMask: mask, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.title = studioName
        window.delegate = self
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed: 0.047, green: 0.052, blue: 0.10, alpha: 1)
        window.minSize = NSSize(width: 900, height: 640)
        window.contentView = container
        let toolbar = NSToolbar(identifier: "StudioNavigator")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.showsBaselineSeparator = false
        toolbar.allowsUserCustomization = false
        toolbar.centeredItemIdentifier = roomPicker
        window.toolbarStyle = .unified
        window.toolbar = toolbar
        if !window.setFrameUsingName("SunStudioMain") {
            if let frame = NSScreen.main?.visibleFrame {
                window.setContentSize(NSSize(width: min(frame.width - 36, 1420), height: min(frame.height - 98, 858)))
            }
            window.center()
        }
        window.setFrameAutosaveName("SunStudioMain")
        if window.frame.width < window.minSize.width || window.frame.height < window.minSize.height {
            var frame = window.frame
            frame.size.width = max(frame.width, window.minSize.width)
            frame.size.height = max(frame.height, window.minSize.height)
            window.setFrame(frame, display: false)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        target = fileRoom ?? .library
        performNext()
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [.flexibleSpace, roomPicker, .flexibleSpace] }
    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [.flexibleSpace, roomPicker] }
    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        guard id == roomPicker else { return nil }
        let item = NSToolbarItem(itemIdentifier: id)
        item.label = StudioLocale.text("洗小土影视工作台模块","Workspaces")
        item.view = selector
        item.visibilityPriority = .user
        return item
    }

    @objc private func pickSegment() {
        guard let selected = Room(rawValue: selector.selectedSegment) else { return }
        select(selected)
    }
    @objc private func pickMenu(_ sender: NSMenuItem) {
        if let selected = Room(rawValue: sender.tag) { select(selected) }
    }

    private func select(_ selected: Room) {
        if let room { selector.selectedSegment = room.rawValue }
        target = selected
        performNext()
    }

    // Finder may deliver files before the window exists or during a save.
    func application(_ application: NSApplication, open urls: [URL]) {
        opening.append(contentsOf: urls.filter(\.isFileURL))
        target = fileRoom
        if let window { window.makeKeyAndOrderFront(nil) }
        performNext()
    }
    @objc private func chooseCanvasFile() {
        let panel = NSOpenPanel()
        panel.title = StudioLocale.text("打开画布工程","Open Canvas Project")
        panel.allowedContentTypes = [UTType(filenameExtension:"suncanvas") ?? .archive]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.beginSheetModal(for:window) { [weak self] result in
            if result == .OK { self?.application(NSApp, open:panel.urls) }
        }
    }
    @objc private func openFiles() {
        if room == .canvas { chooseCanvasFile(); return }
        if let interactive { interactive.perform("projects"); return }
        openPanelRequested = true
        select(.board)
    }

    private func performNext() {
        guard window != nil, !waiting, !terminating else { return }
        guard let next = fileRoom ?? target else { return }
        if room == nil || next == room {
            target = nil
            if room == nil { mount(next) }
            deliverFiles()
            return
        }
        waiting = true
        prepare { [weak self] ok in
            guard let self else { return }
            self.waiting = false
            if self.terminating {
                if ok { self.unmount() }
                else { self.terminating = false }
                NSApp.reply(toApplicationShouldTerminate: ok)
                return
            }
            if ok {
                let requested = self.fileRoom ?? self.target ?? next
                self.target = nil
                if self.room != requested {
                    self.unmount()
                    self.mount(requested)
                }
                self.deliverFiles()
            } else {
                self.target = nil
                self.opening.removeAll()
                self.openPanelRequested = false
            }
        }
    }

    private func deliverFiles() {
        guard let room else { return }
        let files = opening.filter { ($0.pathExtension.lowercased() == "suncanvas") == (room == .canvas) }
        opening.removeAll { files.contains($0) }
        if !files.isEmpty {
            if let board { board.open(urls: files) }
            if let canvas { canvas.open(urls: files) }
        }
        if openPanelRequested, let board {
            openPanelRequested = false
            board.openDocument()
        }
    }

    private func mount(_ selected: Room) {
        let resources = Bundle.main.resourceURL!.appendingPathComponent(selected.folder, isDirectory: true)
        let content: NSView
        switch selected {
        case .interactive:
            let instance = InteractiveModule(window:window,resources:resources)
            interactive = instance
            content = instance.view
        case .atelier:
            let instance = AtelierModule(window: window, resources: resources)
            atelier = instance
            content = instance.view
        case .library:
            let instance = LibraryModule(window: window, resources: resources) { [weak self] name in
                if let destination = Room.allCases.first(where: { $0.folder == name }) {
                    self?.select(destination)
                }
            }
            instance.onLanguageChange = { [weak self, weak instance] code in
                guard let self, let instance, self.library === instance, self.room == .library else { return }
                self.applyLanguage(code)
            }
            library = instance
            content = instance.view
        case .sound:
            let instance = SoundModule(window: window, resources: resources)
            sound = instance
            content = instance.view
        case .study:
            let instance = StudyModule(window: window, resources: resources) { [weak self] url in
                guard let self else { return }
                self.application(NSApp, open: [url])
            }
            study = instance
            content = instance.view
        case .board:
            let instance = BoardModule(window: window, resources: resources)
            board = instance
            instance.didFinishOpening = { [weak self] in self?.performNext() }
            content = instance.view
        case .film:
            let instance = FilmModule(window:window, resources:resources) { [weak self] url in
                self?.application(NSApp, open:[url])
            }
            film = instance
            content = instance.view
        case .canvas:
            let instance = CanvasModule(window:window, resources:resources)
            canvas = instance
            instance.onStoryboard = { [weak self] url in self?.application(NSApp,open:[url]) }
            instance.didFinishOpening = { [weak self] in self?.performNext() }
            content = instance.view
        }
        room = selected
        atelierMenu?.isHidden = selected != .atelier
        interactiveMenu?.isHidden = selected != .interactive
        selector.selectedSegment = selected.rawValue
        for item in roomItems { item.state = item.tag == selected.rawValue ? .on : .off }
        content.frame = container.bounds
        content.autoresizingMask = [.width, .height]
        container.addSubview(content)
        window.makeFirstResponder(content)
    }

    private func prepare(_ completion: @escaping (Bool) -> Void) {
        let check: (String?) -> Void = { [weak self] reason in
            guard let self, let reason, !reason.isEmpty else { completion(true); return }
            completion(false)
            let alert = NSAlert()
            alert.messageText = self.room?.label ?? studioName
            alert.informativeText = reason
            alert.addButton(withTitle: StudioLocale.text("好","OK"))
            if self.window.attachedSheet == nil { alert.beginSheetModal(for: self.window) }
        }
        if let interactive { interactive.prepareToLeave(check) }
        else if let atelier { atelier.prepareToLeave(check) }
        else if let library { library.prepareToLeave(check) }
        else if let sound { sound.prepareToLeave(check) }
        else if let study { study.prepareToLeave(check) }
        else if let board { board.prepareToLeave(completion) }
        else if let film { film.prepareToLeave(check) }
        else if let canvas { canvas.prepareToLeave(check) }
        else { completion(true) }
    }

    private func unmount() {
        container.subviews.forEach { $0.removeFromSuperview() }
        interactive?.stop()
        interactive = nil
        atelier?.stop()
        atelier = nil
        library?.stop()
        library = nil
        sound?.stop()
        study?.stop()
        board?.stop()
        film?.stop()
        film = nil
        canvas?.stop()
        sound = nil
        study = nil
        board = nil
        canvas = nil
        room = nil
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window?.makeKeyAndOrderFront(nil)
        // A normal Dock reopen goes home. Explicit project opens and pending
        // saves always take precedence, including during initial activation.
        guard room != nil, target == nil, fileRoom == nil, !waiting, !terminating,
              window?.attachedSheet == nil else { return true }
        if let library { library.showHome() }
        else { select(.library) }
        return true
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard room != nil else { return .terminateNow }
        if terminating { return .terminateLater }
        terminating = true
        if !waiting {
            // Reply after returning terminateLater, including for a freshly mounted view.
            DispatchQueue.main.async { [self] in
                prepare { [self] ok in
                    if ok { unmount() }
                    else { terminating = false }
                    sender.reply(toApplicationShouldTerminate: ok)
                }
            }
        }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification: Notification) { unmount() }

    @objc private func interactiveCommand(_ sender: NSMenuItem) {
        if let command = sender.representedObject as? String { interactive?.perform(command) }
    }
    @objc private func zoomAtelier(_ sender: NSMenuItem) {
        atelier?.zoom(CGFloat(sender.tag) / 10)
    }

    @objc private func changeLanguage(_ sender: NSMenuItem) {
        applyLanguage(sender.tag == 1 ? "en" : "zh")
    }

    private func applyLanguage(_ choice: String) {
        guard ["zh","en"].contains(choice), StudioLocale.language != choice else { return }
        StudioLocale.set(choice, in: container)
        selector.setAccessibilityLabel(StudioLocale.text("洗小土影视工作台模块", "Workspaces"))
        for entry in Room.allCases {
            selector.setLabel(entry.label, forSegment:entry.rawValue)
            selector.setToolTip("\(entry.label)　⌘\(entry.rawValue + 1)", forSegment:entry.rawValue)
            selector.setWidth(entry.width,forSegment:entry.rawValue)
        }
        selector.invalidateIntrinsicContentSize()
        selector.sizeToFit()
        roomItems.removeAll()
        installMenus()
        atelierMenu?.isHidden = room != .atelier
        for item in roomItems { item.state = item.tag == room?.rawValue ? .on : .off }
    }

    private func menuLabel(_ name: String) -> String {
        guard StudioLocale.english else { return name }
        let words = [
            "关于" + studioName:"About " + studioName, "隐藏" + studioName:"Hide " + studioName, "退出" + studioName:"Quit " + studioName,
            "语言":"Language", "工作区":"Workspace", "文件":"File", "窗口":"Window", "编辑":"Edit",
            "打开工程或剧本…":"Open Project or Script…", "打开画布工程…":"Open Canvas Project…", "关闭窗口":"Close Window",
            "撤销":"Undo", "重做":"Redo", "剪切":"Cut", "复制":"Copy", "粘贴":"Paste", "全选":"Select All",
            "放大页面":"Zoom In", "缩小页面":"Zoom Out", "实际大小":"Actual Size", "最小化":"Minimize", "缩放":"Zoom"
        ]
        return words[name] ?? name
    }

    private func installMenus() {
        let bar = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let menu = NSMenu(title: menuLabel(title))
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
            return menu
        }
        let app = submenu(studioName)
        app.addItem(withTitle: "关于" + studioName, action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏" + studioName, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出" + studioName, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = submenu("文件")
        file.addItem(withTitle: "打开工程或剧本…", action: #selector(openFiles), keyEquivalent: "o").target = self
        file.addItem(withTitle: "打开画布工程…", action: #selector(chooseCanvasFile), keyEquivalent: "").target = self
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = submenu("编辑")
        for (label, action, key) in [("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: label, action: Selector(action), keyEquivalent: key)
        }
        let modules = submenu("工作区")
        for mode in Room.allCases {
            let item = modules.addItem(withTitle: mode.label, action: #selector(pickMenu(_:)), keyEquivalent: String(mode.rawValue + 1))
            item.tag = mode.rawValue
            item.target = self
            roomItems.append(item)
        }
        let zoom = submenu("Atelier")
        atelierMenu = bar.items.last
        atelierMenu?.isHidden = true
        for (title, key, value) in [("放大页面", "=", 1), ("缩小页面", "-", -1), ("实际大小", "0", 0)] {
            let item = zoom.addItem(withTitle: title, action: #selector(zoomAtelier(_:)), keyEquivalent: key)
            item.target = self
            item.tag = value
        }
        let interactive = submenu(Room.interactive.label)
        interactiveMenu = bar.items.last
        interactiveMenu?.isHidden = room != .interactive
        InteractiveModule.populate(interactive,target:self,action:#selector(interactiveCommand(_:)))
        let language = submenu("语言")
        for (tag, label) in ["简体中文","English"].enumerated() {
            let entry = language.addItem(withTitle: label, action:#selector(changeLanguage(_:)), keyEquivalent:"")
            entry.tag = tag
            entry.target = self
            entry.state = (tag == 1) == StudioLocale.english ? .on : .off
        }
        let windows = submenu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        for menu in bar.items.compactMap({$0.submenu}) {
            for item in menu.items where !item.title.isEmpty { item.title = menuLabel(item.title) }
        }
        NSApp.mainMenu = bar
        NSApp.windowsMenu = windows
    }
}

let app = NSApplication.shared
private let studio = Studio()
app.setActivationPolicy(.regular)
app.delegate = studio
app.run()
