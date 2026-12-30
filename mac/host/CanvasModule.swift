import AppKit
import WebKit
import UniformTypeIdentifiers

private enum Workspace: Int, CaseIterable {
    case local, libTV, neoWow, jimeng, tapNow, higgsfield, workRally, moke

    var label: String {
        if StudioLocale.english { return ["Local","LibTV","NeoWoW","Jimeng","TapNow","Higgsfield","WorkRally","MOKE AIGC"][rawValue] }
        switch self {
        case .local: return "本地画布"
        case .libTV: return "LibTV 在线"
        case .neoWow: return "NeoWoW 在线"
        case .jimeng: return "即梦在线"
        case .tapNow: return "TapNow 在线"
        case .higgsfield: return "Higgsfield 在线"
        case .workRally: return "WorkRally 在线"
        case .moke: return "MOKE 在线"
        }
    }

    var shortLabel: String {
        if StudioLocale.english { return label }
        return ["本地画布","LibTV","NeoWoW","即梦","TapNow","Higgsfield","WorkRally","MOKE"][rawValue]
    }

    var exactHost: Bool { self == .workRally || self == .moke }

    var home: URL? {
        switch self {
        case .local: return nil
        case .libTV: return URL(string: "https://www.liblib.tv/")
        case .neoWow: return URL(string: "https://xwow.neodomain.cn/neo-tv")
        case .jimeng: return URL(string: "https://jimeng.jianying.com/ai-tool/home?type=image")
        case .tapNow: return URL(string: "https://tapnow.ai/canvas/projects")
        case .higgsfield: return URL(string: "https://higgsfield.ai/canvas")
        case .workRally: return URL(string: "https://workrally.qq.com/")
        case .moke: return URL(string: "https://www.mokeaigc.ai/")
        }
    }

    var domain: String {
        switch self {
        case .local: return ""
        case .libTV: return "liblib.tv"
        case .neoWow: return "xwow.neodomain.cn"
        case .jimeng: return "jimeng.jianying.com"
        case .tapNow: return "tapnow.ai"
        case .higgsfield: return "higgsfield.ai"
        case .workRally: return "workrally.qq.com"
        case .moke: return "www.mokeaigc.ai"
        }
    }

    func owns(_ url: URL?) -> Bool {
        guard self != .local, let url, url.scheme == "https", let host = url.host?.lowercased(),
              url.user == nil, url.password == nil, url.port == nil || url.port == 443 else { return false }
        if exactHost { return host == domain }
        if self == .libTV && (host == "libtv.com" || host.hasSuffix(".libtv.com")) { return true }
        if self == .neoWow && (host == "neowow.cn" || host.hasSuffix(".neowow.cn")) { return true }
        return host == domain || host.hasSuffix("." + domain)
    }
}

final class CanvasModule: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, NSWindowDelegate {
    let view = NSView()
    private weak var window: NSWindow?
    private let resources: URL
    var onStoryboard: ((URL) -> Void)?
    private let directory: URL
    private let stage = NSView()
    private let status = NSTextField(wrappingLabelWithString: "")
    private let toggle = NSSegmentedControl(labels: Workspace.allCases.map(\.label), trackingMode: .selectOne, target: nil, action: nil)
    private let bar = NSStackView()
    private let siteTools = NSStackView()
    private lazy var barHeight = bar.heightAnchor.constraint(equalToConstant:30)
    private let onlineTools = NSStackView()
    private let retry = NSButton(title: "重新加载", target: nil, action: nil)
    private var web: WKWebView?
    private let folders = StudioCanvasFolders()
    private var server: Process?
    private var launch: URL?
    private var activeDownloads = Set<ObjectIdentifier>()
    private var downloadDestinations: [ObjectIdentifier: (URL, URL)] = [:]
    private var windows: [NSWindow] = []
    private var pendingFiles: [URL] = []
    private var importing = false
    private var importSession: URLSession?
    private var loaded = false
    private var workspace = Workspace.local
    private var online: Bool { workspace != .local }
    private var lastPages: [Workspace: URL] = [:]
    private var compactButtons: [NSButton] = []
    private var layoutObserver: NSObjectProtocol?
    private var failedDestination: URL?
    private var switching = false
    private var stopped = false

    init(window: NSWindow, resources: URL) {
        self.window = window
        self.resources = resources
        directory = Runtime.data("Canvas")
        super.init()
        toggle.target = self
        toggle.action = #selector(changeWorkspace)
        toggle.selectedSegment = 0
        toggle.setAccessibilityLabel("画布工作区")
        toggle.segmentStyle = .rounded
        toggle.selectedSegmentBezelColor = NSColor(white: 0.33, alpha: 1)
        bar.appearance = NSAppearance(named: .darkAqua)
        toggle.toolTip = "在本地画布与在线创作平台之间切换"
        bar.orientation = .horizontal
        bar.spacing = 8
        siteTools.orientation = .horizontal
        siteTools.alignment = .centerY
        siteTools.addArrangedSubview(toolbarButton("返回工作台", "house", #selector(home)))
        siteTools.addArrangedSubview(toggle)
        siteTools.setVisibilityPriority(.mustHold,for:toggle)
        bar.addArrangedSubview(siteTools)
        onlineTools.orientation = .horizontal
        onlineTools.spacing = 5
        onlineTools.addArrangedSubview(toolbarButton("后退", "chevron.backward", #selector(back)))
        onlineTools.addArrangedSubview(toolbarButton("刷新", "arrow.clockwise", #selector(refresh)))
        onlineTools.addArrangedSubview(toolbarButton("打开链接…", "link", #selector(enterURL)))
        onlineTools.addArrangedSubview(toolbarButton("在浏览器打开", "safari", #selector(openBrowser)))
        onlineTools.addArrangedSubview(toolbarButton("回到本地画布", "rectangle.on.rectangle", #selector(localCanvas)))
        for item in onlineTools.arrangedSubviews { onlineTools.setVisibilityPriority(.mustHold,for:item) }
        bar.addArrangedSubview(onlineTools)
        onlineTools.isHidden = true
        retry.target = self
        retry.action = #selector(reload)
        retry.bezelStyle = .rounded
        retry.isHidden = true
        retry.translatesAutoresizingMaskIntoConstraints = false
        stage.addSubview(retry)
        view.postsFrameChangedNotifications = true
        layoutObserver = NotificationCenter.default.addObserver(forName: NSView.frameDidChangeNotification,
            object: view, queue: .main) { [weak self] _ in self?.layoutControls() }
        layoutControls()
        status.alignment = .center
        status.textColor = .labelColor
        status.drawsBackground = true
        status.backgroundColor = .windowBackgroundColor
        for item in [bar, stage] as [NSView] { view.addSubview(item); item.translatesAutoresizingMaskIntoConstraints = false }
        stage.addSubview(status)
        status.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo:view.leadingAnchor, constant:13), bar.topAnchor.constraint(equalTo:view.topAnchor, constant:4),
            barHeight, bar.trailingAnchor.constraint(lessThanOrEqualTo:view.trailingAnchor,constant:-8),
            stage.topAnchor.constraint(equalTo:bar.bottomAnchor, constant:3), stage.bottomAnchor.constraint(equalTo:view.bottomAnchor),
            stage.leadingAnchor.constraint(equalTo:view.leadingAnchor), stage.trailingAnchor.constraint(equalTo:view.trailingAnchor),
            status.centerXAnchor.constraint(equalTo:stage.centerXAnchor), status.centerYAnchor.constraint(equalTo:stage.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo:stage.widthAnchor, multiplier:0.85),
            retry.topAnchor.constraint(equalTo: status.bottomAnchor, constant: 12),
            retry.centerXAnchor.constraint(equalTo: stage.centerXAnchor)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(refreshLanguage), name: StudioLocale.changed, object:nil)
        refreshLanguage()
        loadLocal()
    }

    @objc private func refreshLanguage() {
        let titles = StudioLocale.english
            ? ["Home","Back","Refresh","Open Link…","Open in Browser","Local Canvas"]
            : ["返回工作台","后退","刷新","打开链接…","在浏览器打开","回到本地画布"]
        for (button,title) in zip(compactButtons,titles) {
            button.title = title
            button.setAccessibilityLabel(title)
            button.toolTip = title
        }
        toggle.setAccessibilityLabel(StudioLocale.text("画布工作区","Canvas workspaces"))
        for site in Workspace.allCases {
            toggle.setLabel(site.label,forSegment:site.rawValue)
            let tip = site.home?.host.map { site.label + " · " + $0 } ?? site.label
            toggle.setToolTip(tip,forSegment:site.rawValue)
        }
        retry.title = StudioLocale.text("重新加载","Retry")
        toggle.invalidateIntrinsicContentSize()
        layoutControls()
    }

    private func toolbarButton(_ title: String, _ symbol: String, _ action: Selector) -> NSButton {
        let button = NSButton(title: title, target: self, action: action)
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
        button.imagePosition = .imageLeading
        button.imageScaling = .scaleProportionallyDown
        button.setAccessibilityLabel(title)
        button.toolTip = title
        button.bezelStyle = .rounded
        compactButtons.append(button)
        return button
    }

    private func layoutControls() {
        let width = view.bounds.width > 0 ? view.bounds.width : (window?.contentLayoutRect.width ?? 900)
        let usable = width - 32
        let size: NSControl.ControlSize = width < 1080 ? .small : .regular
        for button in compactButtons {
            button.controlSize = size
            button.imagePosition = .imageLeading
        }
        toggle.controlSize = size
        siteTools.spacing = width < 1080 ? 4 : 8
        func labelSites(short: Bool) {
            for site in Workspace.allCases {
                let label = short ? site.shortLabel : site.label
                if toggle.label(forSegment:site.rawValue) != label {
                    toggle.setLabel(label,forSegment:site.rawValue)
                }
            }
            toggle.invalidateIntrinsicContentSize()
        }
        // Keep all eight tabs visible, with the full service name in each tooltip.
        labelSites(short: width < 1020)
        let home = compactButtons[0]
        func firstRowWidth() -> CGFloat {
            toggle.intrinsicContentSize.width + siteTools.spacing + home.intrinsicContentSize.width
        }
        if firstRowWidth() > usable {
            labelSites(short:true)
            if firstRowWidth() > usable && home.image != nil { home.imagePosition = .imageOnly }
        }
        let commands = compactButtons.dropFirst()
        let actionsWidth = commands.reduce(CGFloat(0)) { $0 + $1.intrinsicContentSize.width + onlineTools.spacing }
        let twoRows = online && (width < 1160 || firstRowWidth() + 8 + actionsWidth > usable)
        if twoRows && actionsWidth > usable {
            for button in commands where button.image != nil { button.imagePosition = .imageOnly }
        }
        bar.orientation = twoRows ? .vertical : .horizontal
        bar.alignment = twoRows ? .leading : .centerY
        bar.spacing = twoRows ? 3 : 8
        barHeight.constant = twoRows ? 60 : 30
    }

    private func makeView(remote: Bool) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = remote ? .default() : .nonPersistent()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.preferences.isElementFullscreenEnabled = true
        if !remote {
            StudioLocale.install(cfg,resources:resources)
            cfg.userContentController.add(self, name: "officialCanvas")
            cfg.userContentController.add(self, name: "openLibrary")
            cfg.userContentController.add(self, name: "storyboardProject")
        }
        let page = WKWebView(frame: stage.bounds, configuration: cfg)
        page.autoresizingMask = [.width, .height]
        page.navigationDelegate = self
        page.uiDelegate = self
        page.allowsBackForwardNavigationGestures = remote
        stage.addSubview(page, positioned:.below, relativeTo:nil)
        web = page
        return page
    }

    private func message(_ value: String, retry canRetry: Bool = false) {
        status.stringValue = value
        status.isHidden = false
        retry.isHidden = !canRetry
    }

    private func loadLocal() {
        workspace = .local
        failedDestination = nil
        onlineTools.isHidden = true
        layoutControls()
        toggle.selectedSegment = 0
        let page = makeView(remote:false)
        message(StudioLocale.text("正在打开本地画布…","Opening local canvas…"))
        let task = Process(), pipe = Pipe()
        do {
            try FileManager.default.createDirectory(at:directory, withIntermediateDirectories:true)
            task.executableURL = Runtime.python
            task.environment = Runtime.environment()
            task.environment?["STUDIO_CANVAS_FOLDER"] = folders.makeKey()
            task.arguments = ["-B","-u",resources.appendingPathComponent("server.py").path, "--data",directory.path,"--parent",String(ProcessInfo.processInfo.processIdentifier)]
            task.currentDirectoryURL = directory
            task.standardOutput = pipe
            task.standardError = FileHandle.nullDevice
            server = task
            task.terminationHandler = { [weak self] proc in
                DispatchQueue.main.async {
                    guard let self, self.server === proc, !self.stopped else { return }
                    self.message("本地画布服务已停止。",retry:true)
                }
            }
            try task.run()
            DispatchQueue.global(qos:.userInitiated).async { [weak self, weak page] in
                var buffer = Data()
                while buffer.count < 4096 && !buffer.contains(10) {
                    let chunk = pipe.fileHandleForReading.availableData
                    if chunk.isEmpty { break }
                    buffer.append(chunk)
                }
                let line = String(decoding:buffer.prefix(while:{$0 != 10}),as:UTF8.self)
                DispatchQueue.main.async {
                    guard let self, let page, self.web === page, self.server === task, !self.stopped else { return }
                    guard let url = URL(string:line), url.host == "127.0.0.1", url.port != nil, url.scheme == "http", url.path == "/launch" else {
                        self.message("本地画布未能启动。",retry:true); return
                    }
                    self.launch = url
                    self.folders.attach(page, origin: url) { [weak self] in
                        guard let self else { return false }
                        return self.loaded && !self.stopped && !self.switching && !self.online && self.server?.isRunning == true
                    }
                    page.load(URLRequest(url:url))
                }
            }
        } catch { message("无法启动本地画布。\n" + error.localizedDescription,retry:true) }
    }

    private func loadOnline(_ site: Workspace, preferred: URL? = nil) {
        guard let home = site.home else { return }
        workspace = site
        failedDestination = nil
        toggle.selectedSegment = site.rawValue
        onlineTools.isHidden = false
        layoutControls()
        let destination = preferred.flatMap { site.owns($0) ? $0 : nil } ?? (site == .libTV ? lastPages[site] : nil) ?? home
        message(StudioLocale.text("正在连接","Connecting to ") + site.label + "…")
        makeView(remote: true).load(URLRequest(url: destination))
    }

    private func switchTo(_ site: Workspace, url: URL? = nil) {
        toggle.selectedSegment = workspace.rawValue
        guard !stopped, !switching else { return }
        if workspace == site {
            if let url, site.owns(url), !loaded { web?.load(URLRequest(url:url)) }
            return
        }
        switching = true
        checkBeforeLeaving { [weak self] reason in
            guard let self, !self.stopped else { return }
            self.switching = false
            if let reason {
                if !reason.isEmpty && reason != "已留在在线画布。" { self.inform(reason) }
                return
            }
            self.releasePage()
            if site == .local { self.loadLocal() } else { self.loadOnline(site, preferred: url) }
        }
    }

    @objc private func changeWorkspace() {
        guard let site = Workspace(rawValue: toggle.selectedSegment) else { return }
        switchTo(site, url: site == .libTV ? nil : site.home)
    }
    @objc private func home() {
        guard !switching, !stopped else { return }
        Runtime.openLibrary?()
    }
    @objc private func localCanvas() { switchTo(.local) }
    @objc private func openBrowser() {
        guard online else { return }
        let current = web?.url.flatMap { $0.scheme == "https" && remoteNavigation($0) ? $0 : nil }
        if let url = current ?? failedDestination ?? lastPages[workspace] ?? workspace.home { NSWorkspace.shared.open(url) }
    }
    @objc private func back() {
        guard !switching, !stopped else { return }
        if web?.canGoBack == true { web?.goBack() } else { switchTo(.local) }
    }
    @objc private func refresh() {
        guard online, !switching, !stopped, !importing, activeDownloads.isEmpty else { return }
        if !retry.isHidden || web?.url == nil { reload(); return }
        web?.reloadFromOrigin()
    }
    @objc private func reload() {
        guard !switching, activeDownloads.isEmpty, !importing, !stopped else { return }
        let site = workspace
        let desired = failedDestination ?? web?.url
        releasePage()
        if site == .local { loadLocal() } else { loadOnline(site, preferred: desired) }
    }

    @objc private func enterURL() {
        guard let window, window.attachedSheet == nil, online else { return }
        let site = workspace
        let alert = NSAlert()
        alert.messageText = "打开" + site.label + "链接"
        let input = NSTextField(frame:NSRect(x:0,y:0,width:440,height:24))
        input.placeholderString = "粘贴 " + site.domain + " 的项目或分享链接"
        alert.accessoryView = input
        alert.addButton(withTitle:"打开"); alert.addButton(withTitle:"取消")
        alert.window.initialFirstResponder = input
        alert.beginSheetModal(for:window) { [weak self] result in
            guard result == .alertFirstButtonReturn, let self, self.workspace == site else { return }
            guard let url = URL(string:input.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)), site.owns(url) else {
                self.inform("请输入 " + site.domain + " 的 HTTPS 链接。"); return
            }
            self.web?.load(URLRequest(url:url))
        }
    }

    private func inform(_ text: String) {
        guard let window, window.attachedSheet == nil, !stopped else { return }
        let alert = NSAlert()
        alert.messageText = "画布"
        alert.informativeText = text
        alert.addButton(withTitle:"好")
        alert.beginSheetModal(for:window)
    }

    private func local(_ url: URL?) -> Bool {
        guard let url, let origin = launch else { return false }
        return url.scheme == "http" && url.host == "127.0.0.1" && url.port == origin.port && url.user == nil && url.password == nil
    }

    func userContentController(_ controller: WKUserContentController, didReceive event: WKScriptMessage) {
        if !online, Runtime.handleLibrary(event, in: web, origin: launch) { return }
        guard !online, event.webView === web, event.frameInfo.isMainFrame, local(event.frameInfo.request.url),
              let raw = event.body as? String else { return }
        if event.name == "storyboardProject" {
            guard raw.range(of:"^[0-9a-fA-F-]{32,36}\\.jingxu$",options:.regularExpression) != nil else { return }
            let folder = directory.appendingPathComponent("镜序交接",isDirectory:true)
            let url = folder.appendingPathComponent(raw)
            guard url.resolvingSymlinksInPath().deletingLastPathComponent().path == folder.standardizedFileURL.path,
                  (try? url.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile) == true else { return }
            onStoryboard?(url)
            return
        }
        guard event.name == "officialCanvas" else { return }
        if raw == "open" { switchTo(.libTV) }
        else if let url = URL(string:raw), Workspace.libTV.owns(url) { switchTo(.libTV,url:url) }
    }

    private func remoteNavigation(_ url: URL) -> Bool {
        if url.scheme == "about" { return url.absoluteString == "about:blank" || url.absoluteString == "about:srcdoc" }
        if url.scheme == "blob" {
            guard url.absoluteString.hasPrefix("blob:https://") else { return false }
            return !workspace.exactHost || workspace.owns(URL(string:String(url.absoluteString.dropFirst(5))))
        }
        if workspace.exactHost { return workspace.owns(url) }
        guard url.scheme == "https", let host = url.host?.lowercased(), !host.isEmpty,
              host != "localhost", !host.hasSuffix(".localhost"), !host.hasSuffix(".local"),
              host.contains("."), !host.allSatisfy({$0.isNumber || $0 == "."}), !host.contains(":") else { return false }
        return true
    }

    func webView(_ page: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !stopped, let url = action.request.url else { decisionHandler(.cancel); return }
        let allowed = online ? remoteNavigation(url) : (local(url) || (url.scheme == "blob" && url.absoluteString.hasPrefix("blob:http://127.0.0.1:\(launch?.port ?? 0)/")))
        guard allowed else { decisionHandler(.cancel); return }
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }

    func webView(_ page: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if workspace.exactHost && response.response.url.map(remoteNavigation) != true {
            decisionHandler(.cancel); return
        }
        let attachment = ((response.response as? HTTPURLResponse)?.value(forHTTPHeaderField:"Content-Disposition") ?? "").lowercased().hasPrefix("attachment")
        decisionHandler(!stopped && (attachment || !response.canShowMIMEType) ? .download : (stopped ? .cancel : .allow))
    }
    func webView(_ page: WKWebView, didFinish navigation: WKNavigation!) {
        guard page === web, !stopped else { return }
        status.isHidden = true
        retry.isHidden = true
        loaded = true
        failedDestination = nil
        if online, let url = page.url, workspace.owns(url) { lastPages[workspace] = url }
        if !online { continueImport() }
    }
    func webView(_ page: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard page === web, !stopped, (error as NSError).code != NSURLErrorCancelled else { return }
        if online, let failed = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL, workspace.owns(failed) {
            failedDestination = failed
        }
        message(workspace.label + "暂时无法载入。\n" + error.localizedDescription, retry:true)
    }
    func webView(_ page: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        webView(page, didFailProvisionalNavigation: navigation, withError: error)
    }
    func webViewWebContentProcessDidTerminate(_ page: WKWebView) {
        if page === web, !stopped { message("画布页面已停止响应，可以重新加载。",retry:true) }
    }

    func webView(_ sender: WKWebView, createWebViewWith config: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard online, !stopped, action.request.url.map(remoteNavigation) ?? !workspace.exactHost else { return nil }
        let popup = WKWebView(frame:.zero,configuration:config)
        popup.navigationDelegate = self
        popup.uiDelegate = self
        let w = NSWindow(contentRect:NSRect(x:0,y:0,width:1000,height:680),
                         styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        w.isReleasedWhenClosed = false
        w.title = workspace.label
        w.contentView = popup
        w.center()
        w.delegate = self
        windows.append(w)
        w.makeKeyAndOrderFront(nil)
        return popup
    }
    func windowWillClose(_ notification: Notification) {
        guard let w = notification.object as? NSWindow else { return }
        if let page = w.contentView as? WKWebView { page.stopLoading(); page.uiDelegate = nil; page.navigationDelegate = nil }
        w.contentView = nil
        windows.removeAll { $0 === w }
    }
    func webViewDidClose(_ page: WKWebView) { windows.first(where:{$0.contentView === page})?.close(); windows.removeAll{!$0.isVisible} }

    func webView(_ page: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard !stopped, let w = page.window, w.attachedSheet == nil else { completionHandler(nil); return }
        let p = NSOpenPanel()
        p.canChooseFiles = true
        p.canChooseDirectories = parameters.allowsDirectories
        p.allowsMultipleSelection = parameters.allowsMultipleSelection
        p.beginSheetModal(for:w) { response in completionHandler(response == .OK ? p.urls : nil) }
    }

    private func dialog(_ page: WKWebView, text: String, cancel: Bool, input: NSTextField? = nil, done: @escaping (Bool)->Void) {
        guard let w = page.window, w.attachedSheet == nil, !stopped else { done(false); return }
        let alert = NSAlert()
        alert.messageText = online ? (page.url?.host ?? workspace.label) : "本地画布"
        alert.informativeText = String(text.prefix(3500))
        alert.addButton(withTitle:"确定")
        if cancel { alert.addButton(withTitle:"取消") }
        if let input { alert.accessoryView = input; alert.window.initialFirstResponder = input }
        alert.beginSheetModal(for:w) { done($0 == .alertFirstButtonReturn) }
    }
    func webView(_ page: WKWebView, runJavaScriptAlertPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) { dialog(page,text:text,cancel:false){ _ in completionHandler() } }
    func webView(_ page: WKWebView, runJavaScriptConfirmPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { dialog(page,text:text,cancel:true,done:completionHandler) }
    func webView(_ page: WKWebView, runJavaScriptTextInputPanelWithPrompt text: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let input = NSTextField(frame:NSRect(x:0,y:0,width:330,height:24))
        input.stringValue = defaultText ?? ""
        dialog(page,text:text,cancel:true,input:input) { completionHandler($0 ? input.stringValue : nil) }
    }

    func webView(_ page: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { track(download) }
    func webView(_ page: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { track(download) }
    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        let allowed = !workspace.exactHost || workspace.owns(request.url)
        decisionHandler(!stopped && allowed ? .allow : .cancel)
    }
    private func track(_ task: WKDownload) { activeDownloads.insert(ObjectIdentifier(task)); task.delegate = self }
    func download(_ task: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let w = task.webView?.window ?? window, w.attachedSheet == nil, !stopped else { activeDownloads.remove(ObjectIdentifier(task)); completionHandler(nil); return }
        let panel = NSSavePanel()
        if let folder = UserDefaults.standard.url(forKey:"CanvasExportDirectory"), FileManager.default.fileExists(atPath:folder.path) { panel.directoryURL = folder }
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.canCreateDirectories = true
        panel.beginSheetModal(for:w) { [weak self] response in
            guard response == .OK, let target = panel.url, let self, !self.stopped else { self?.activeDownloads.remove(ObjectIdentifier(task)); completionHandler(nil); return }
            let stage = target.deletingLastPathComponent().appendingPathComponent(".sun-download-" + UUID().uuidString)
            UserDefaults.standard.set(target.deletingLastPathComponent(),forKey:"CanvasExportDirectory")
            self.downloadDestinations[ObjectIdentifier(task)] = (stage,target)
            completionHandler(stage)
        }
    }
    func downloadDidFinish(_ task: WKDownload) {
        let id = ObjectIdentifier(task)
        activeDownloads.remove(id)
        guard let (stage, target) = downloadDestinations.removeValue(forKey:id) else { return }
        do {
            if FileManager.default.fileExists(atPath:target.path) { _ = try FileManager.default.replaceItemAt(target,withItemAt:stage) }
            else { try FileManager.default.moveItem(at:stage,to:target) }
        } catch { try? FileManager.default.removeItem(at:stage); inform("保存文件失败。"+error.localizedDescription) }
    }
    func download(_ task: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let id = ObjectIdentifier(task)
        if let (stage,_) = downloadDestinations.removeValue(forKey:id) { try? FileManager.default.removeItem(at:stage) }
        activeDownloads.remove(id)
        if (error as NSError).code != NSURLErrorCancelled { inform("下载失败。"+error.localizedDescription) }
    }

    var didFinishOpening: (() -> Void)?

    func open(urls: [URL]) {
        pendingFiles.append(contentsOf:urls.filter{$0.isFileURL && $0.pathExtension.lowercased() == "suncanvas"})
        if online { switchTo(.local) } else { continueImport() }
    }
    private func continueImport() {
        guard !stopped, !online, loaded, !importing, let web, let launch, let file = pendingFiles.first else { return }
        importing = true
        pendingFiles.removeFirst()
        func finish(_ error: String?) {
            self.importing = false
            if let error { self.inform(error) }
            self.continueImport()
            if self.pendingFiles.isEmpty && !self.importing { self.didFinishOpening?() }
        }
        web.callAsyncJavaScript("await window.canvasReady; return typeof window.canvasOpenProject === 'function';",arguments:[:],in:nil,in:.page) { [weak self,weak web] result in
            guard let self, let web, self.web === web else { return }
            guard case .success(let value) = result, value as? Bool == true else { finish("画布尚未就绪，请重新打开工程。"); return }
            web.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
                guard let self, !self.stopped else { return }
                let url = launch.deletingLastPathComponent().appendingPathComponent("api/import")
                var parts = URLComponents(url:url,resolvingAgainstBaseURL:false)!
                parts.query = nil
                var req = URLRequest(url:parts.url!)
                req.httpMethod = "POST"
                req.setValue("application/octet-stream",forHTTPHeaderField:"Content-Type")
                req.setValue("http://127.0.0.1:\(launch.port!)",forHTTPHeaderField:"Origin")
                for (k,v) in HTTPCookie.requestHeaderFields(with:cookies.filter{$0.domain == "127.0.0.1"}) { req.setValue(v,forHTTPHeaderField:k) }
                let session = URLSession(configuration:.ephemeral)
                self.importSession = session
                let task = session.uploadTask(with:req,fromFile:file) { data, reply, error in
                    DispatchQueue.main.async {
                        session.finishTasksAndInvalidate()
                        self.importSession = nil
                        guard !self.stopped else { return }
                        guard error == nil, let r = reply as? HTTPURLResponse, r.statusCode >= 200 && r.statusCode < 300, let data,
                              let body = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
                              let id = (body["id"] as? String) ?? ((body["project"] as? [String:Any])?["id"] as? String) else {
                            finish("工程导入失败。请检查文件是否为有效的 .suncanvas 工程。"); return
                        }
                        web.callAsyncJavaScript("await window.canvasReady; await window.canvasOpenProject(id); return true;",arguments:["id":id],in:nil,in:.page) { result in
                            if case .failure(let e) = result { finish(e.localizedDescription) } else { finish(nil) }
                        }
                    }
                }
                task.resume()
            }
        }
    }

    func prepareToLeave(_ done: @escaping (String?) -> Void) {
        if switching { done("正在切换画布工作区。"); return }
        checkBeforeLeaving(done)
    }
    private func checkBeforeLeaving(_ done: @escaping (String?) -> Void) {
        if folders.busy { done("请先完成或取消文件夹授权。"); return }
        guard !stopped else { done(nil); return }
        if !activeDownloads.isEmpty || importing { done("请等待当前文件传输完成。"); return }
        guard let page = web else { done(nil); return }
        if online {
            let urls = [page.url] + windows.filter(\.isVisible).compactMap { ($0.contentView as? WKWebView)?.url }
            let openEditors = loaded && urls.compactMap { $0 }.contains { url in
                guard url.path.hasPrefix("/canvas"), !url.path.contains("share") else { return false }
                if workspace.owns(url), url.path == workspace.home?.path, url.query == workspace.home?.query { return false }
                return true
            }
            if openEditors, let w = window, w.attachedSheet == nil {
                let alert = NSAlert(); alert.messageText = "离开" + workspace.label + "画布？"; alert.informativeText = "请先确认在线工程的修改已经保存。"
                alert.addButton(withTitle:"继续编辑"); alert.addButton(withTitle:"离开")
                alert.beginSheetModal(for:w) { done($0 == .alertSecondButtonReturn ? nil : "已留在在线画布。") }
            } else if window?.attachedSheet != nil { done("请先关闭当前对话框。") } else { done(nil) }
            return
        }
        guard loaded else { done(nil); return }
        let check = """
        await window.canvasReady;
        const reason = await window.canvasPrepareToLeave?.();
        const response = await fetch('/api/activity', {cache:'no-store'});
        if (!response.ok) throw Error('无法确认画布任务状态。');
        const activity = await response.json();
        if (activity.cloud || activity.processing) return {canStop:true, cloud:!!activity.cloud};
        return reason || (activity.busy ? '正在写入文件，请稍后再试。' : null);
        """
        page.callAsyncJavaScript(check,arguments:[:],in:nil,in:.page) { [weak self] result in
            switch result {
            case .success(let value):
                guard let state = value as? [String:Any], state["canStop"] as? Bool == true else { done(value as? String); return }
                guard let self, let w = self.window, w.attachedSheet == nil else { done("画布仍有任务在运行。"); return }
                let alert = NSAlert()
                alert.messageText = "画布仍有任务在运行"
                alert.informativeText = state["cloud"] as? Bool == true
                    ? "离开会停止本机等待。已提交给 LibTV 的任务可能继续运行和扣费，可在官方项目查看。"
                    : "离开将中止当前媒体处理。已保存的节点与素材仍可使用。"
                alert.addButton(withTitle:"继续任务"); alert.addButton(withTitle:"停止本地处理并离开")
                alert.beginSheetModal(for:w) { choice in
                    guard choice == .alertSecondButtonReturn else { done("已留在画布。"); return }
                    page.callAsyncJavaScript("await window.canvasFlushForExit(); return true;",arguments:[:],in:nil,in:.page){ result in
                        if case .failure(let e) = result { done("保存节点失败。"+e.localizedDescription) } else { done(nil) }
                    }
                }
            case .failure(let e):
                guard let self, let w = self.window, w.attachedSheet == nil else { done("无法确认画布保存状态。"); return }
                let alert = NSAlert()
                alert.messageText = "无法确认画布保存状态"
                alert.informativeText = "离开可能丢失最后一次编辑。" + e.localizedDescription
                alert.addButton(withTitle:"留在画布"); alert.addButton(withTitle:"仍要离开")
                alert.beginSheetModal(for:w) { done($0 == .alertSecondButtonReturn ? nil : "已留在画布。") }
            }
        }
    }
    private func releasePage() {
        folders.detach()
        importSession?.invalidateAndCancel()
        importSession = nil
        for w in windows { w.close(); w.contentView = nil }
        windows.removeAll()
        if let web {
            web.configuration.userContentController.removeAllScriptMessageHandlers()
            web.navigationDelegate = nil; web.uiDelegate = nil; web.stopLoading()
            web.removeFromSuperview()
        }
        web = nil
        let task = server
        server = nil
        task?.terminationHandler = nil
        if task?.isRunning == true { task?.terminate() }
        launch = nil
        loaded = false
    }
    func stop() {
        stopped = true
        NotificationCenter.default.removeObserver(self, name: StudioLocale.changed, object:nil)
        if let layoutObserver { NotificationCenter.default.removeObserver(layoutObserver); self.layoutObserver = nil }
        releasePage()
        pendingFiles.removeAll()
    }
}
