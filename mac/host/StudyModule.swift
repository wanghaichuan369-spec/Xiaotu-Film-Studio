import AppKit
import WebKit
import UniformTypeIdentifiers

final class StudyModule: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    let view = NSView()
    private weak var window: NSWindow?
    private let resources: URL
    private let dataDirectory: URL
    private let onPractice: (URL) -> Void
    private var web: WKWebView?
    private var server: Process?
    private var launchURL: URL?
    private var siteWindow: StudySiteWindow?
    private let captionKey = (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    private var ready = false
    private var stopped = false
    private var downloads = [ObjectIdentifier: WKDownload]()
    private let status = NSTextField(wrappingLabelWithString: "正在打开学习库…")

    init(window: NSWindow, resources: URL, dataDirectory: URL? = nil, onPractice: @escaping (URL) -> Void) {
        self.window = window
        self.resources = resources
        self.onPractice = onPractice
        self.dataDirectory = dataDirectory ?? Runtime.data("Study")
        super.init()
        let configuration = WKWebViewConfiguration()
        Runtime.addAmbient(to: configuration, resources: resources)
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        if #available(macOS 12.3, *) { configuration.preferences.isElementFullscreenEnabled = true }
        configuration.userContentController.add(self, name: "studyPractice")
        configuration.userContentController.add(self, name: "studyWeb")
        configuration.userContentController.add(self, name: "openLibrary")
        let browser = WKWebView(frame: .zero, configuration: configuration)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.translatesAutoresizingMaskIntoConstraints = false
        self.web = browser
        view.addSubview(browser)
        status.font = .systemFont(ofSize: 17)
        status.alignment = .center
        status.textColor = .secondaryLabelColor
        status.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(status)
        NSLayoutConstraint.activate([
            browser.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            browser.topAnchor.constraint(equalTo: view.topAnchor),
            browser.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            status.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.8)
        ])
        do { try startServer() } catch { showError("学习库无法启动。\n" + error.localizedDescription) }
    }

    private func showError(_ text: String) {
        guard !stopped else { return }
        ready = false
        web?.isHidden = true
        status.isHidden = false
        status.stringValue = text
    }

    private func startServer() throws {
        try FileManager.default.createDirectory(at: dataDirectory, withIntermediateDirectories: true)
        let worker = Process()
        worker.executableURL = Runtime.python
        worker.arguments = [resources.appendingPathComponent("server.py").path, "--data", dataDirectory.path,
                            "--parent", String(ProcessInfo.processInfo.processIdentifier)]
        worker.environment = Runtime.environment()
        worker.environment?["STUDIO_CAPTION_KEY"] = captionKey
        worker.currentDirectoryURL = dataDirectory
        let pipe = Pipe()
        worker.standardOutput = pipe
        let log = dataDirectory.appendingPathComponent("运行日志.txt")
        if !FileManager.default.fileExists(atPath: log.path) {
            FileManager.default.createFile(atPath: log.path, contents: nil)
        }
        let logHandle = try FileHandle(forWritingTo: log)
        logHandle.seekToEndOfFile()
        worker.standardError = logHandle
        worker.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                guard let self = self, self.server === finished else { return }
                self.showError("本地学习服务已停止。可切换后重新打开学习模块。")
            }
        }
        server = worker
        do { try worker.run() } catch {
            server = nil
            throw error
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let data = pipe.fileHandleForReading.availableData
            let raw = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let url = raw.flatMap(URL.init(string:))
            DispatchQueue.main.async {
                guard let self = self, !self.stopped, self.server === worker else { return }
                guard let url = url, url.scheme == "http", url.host == "127.0.0.1", url.port != nil,
                      url.path == "/launch" else {
                    self.showError("学习服务未能载入，切换后可重新打开学习模块。")
                    return
                }
                self.launchURL = url
                self.web?.load(URLRequest(url: url))
            }
        }
    }

    private func local(_ url: URL?) -> Bool {
        guard let url = url, let origin = launchURL else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !stopped, let url = navigationAction.request.url, local(url) else {
            decisionHandler(.cancel)
            return
        }
        let audioDownload = navigationAction.shouldPerformDownload && url.path.hasPrefix("/book-audio/")
        decisionHandler(audioDownload ? .download : .allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        status.isHidden = true
        webView.isHidden = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showError("学习页面无法载入。\n" + error.localizedDescription) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        if !stopped, let url = launchURL, server?.isRunning == true { webView.load(URLRequest(url: url)) }
    }

    private func trustedStudyPage(_ page: WKWebView, frame: WKFrameInfo) -> Bool {
        guard !stopped, ready, server?.isRunning == true, page === web, page.window === window,
              frame.isMainFrame, frame.webView === page, let url = page.url, let source = frame.request.url,
              local(url), local(source), url.user == nil, url.password == nil,
              ["", "/", "/index.html"].contains(url.path) else { return false }
        let origin = frame.securityOrigin
        return origin.protocol == "http" && origin.host == "127.0.0.1" && origin.port == launchURL?.port
    }

    private func openStudySite(_ message: WKScriptMessage) {
        guard let page = message.webView, trustedStudyPage(page, frame: message.frameInfo),
              let payload = message.body as? [String: Any], let raw = payload["url"] as? String,
              let launchURL, let endpoint = URL(string: "/api/subtitles/translate", relativeTo: launchURL)?.absoluteURL,
              let mode = payload["mode"] as? String, StudySiteWindow.modes.contains(mode),
              let data = try? Data(contentsOf: resources.appendingPathComponent("ui/sites.json")),
              let sites = try? JSONDecoder().decode([StudySiteWindow.Site].self, from: data),
              let site = sites.first(where: { $0.url == raw }),
              let location = URL(string: site.url), StudySiteWindow.allowed(location) else { return }
        let overlay = try? String(contentsOf: resources.appendingPathComponent("ui/caption-overlay.js"), encoding: .utf8)
        if siteWindow?.closed != false {
            siteWindow = StudySiteWindow(script: overlay, endpoint: endpoint, key: captionKey, running: { [weak self] in
                guard let self else { return false }
                return !self.stopped && self.server?.isRunning == true
            })
        }
        siteWindow?.show(location, title: site.title, mode: mode)
    }

    func webView(_ page: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard trustedStudyPage(page, frame: frame), let window, window.attachedSheet == nil else {
            completionHandler(nil); return
        }
        let picker = NSOpenPanel()
        picker.title = "打开 SRT 或 VTT 字幕"
        picker.prompt = "打开字幕"
        picker.allowedContentTypes = ["srt", "vtt"].compactMap { UTType(filenameExtension: $0) }
        picker.allowsOtherFileTypes = false
        picker.canChooseFiles = true
        picker.canChooseDirectories = false
        picker.canCreateDirectories = false
        picker.resolvesAliases = false
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.beginSheetModal(for: window) { [weak self] choice in
            guard choice == .OK, let self, self.trustedStudyPage(page, frame: frame),
                  !picker.urls.isEmpty, picker.urls.allSatisfy({ file in
                      guard file.isFileURL, ["srt","vtt"].contains(file.pathExtension.lowercased()),
                            !file.pathComponents.contains(where: { $0.contains("别动") || $0.contains("別動") }),
                            file.standardizedFileURL.path == file.resolvingSymlinksInPath().standardizedFileURL.path,
                            let flags = try? file.resourceValues(forKeys: [.isRegularFileKey,.isAliasFileKey]) else { return false }
                      return flags.isRegularFile == true && flags.isAliasFile != true
                  }) else { completionHandler(nil); return }
            completionHandler(picker.urls)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if Runtime.handleLibrary(message, in: web, origin: launchURL) { return }
        if message.name == "studyWeb" { openStudySite(message); return }
        guard !stopped, message.name == "studyPractice", message.frameInfo.isMainFrame,
              local(message.frameInfo.request.url), let raw = message.body as? String else { return }
        let path = URL(fileURLWithPath: raw).standardizedFileURL.resolvingSymlinksInPath()
        let exercises = dataDirectory.appendingPathComponent("研习练习").standardizedFileURL.resolvingSymlinksInPath()
        guard path.pathExtension == "jingxu", path.deletingLastPathComponent().path == exercises.path,
              (try? path.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return }
        onPractice(path)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        downloads[ObjectIdentifier(download)] = download
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard !stopped, let window = window else { completionHandler(nil); return }
        let panel = NSSavePanel()
        panel.title = "另存书籍音频"
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] result in
            if result != .OK { self?.downloads.removeValue(forKey: ObjectIdentifier(download)) }
            completionHandler(result == .OK && self?.stopped == false ? panel.url : nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        if !stopped, let window = window, (error as NSError).code != NSURLErrorCancelled {
            NSAlert(error: error).beginSheetModal(for: window)
        }
    }

    private func confirmLeave(_ message: String, proceed: @escaping () -> Void, stay: @escaping () -> Void) {
        guard let window = window, window.attachedSheet == nil else { stay(); return }
        let alert = NSAlert()
        alert.messageText = "离开学习？"
        alert.informativeText = message
        alert.addButton(withTitle: "留在学习")
        alert.addButton(withTitle: "离开")
        alert.beginSheetModal(for: window) { choice in
            if choice == .alertSecondButtonReturn { proceed() } else { stay() }
        }
    }

    func prepareToLeave(_ done: @escaping (String?) -> Void) {
        guard !stopped, let web = web, ready, server?.isRunning == true else { done(nil); return }
        if window?.attachedSheet != nil { done("请先完成当前对话框中的操作。"); return }
        let stay = { done("已留在学习。") }
        func flush() {
            web.callAsyncJavaScript("if (window.yingkeFlush) await window.yingkeFlush(); return true;",
                                    arguments: [:], in: nil, in: .page) { [weak self] result in
                if case .failure(let error) = result, let self = self, !self.stopped {
                    self.confirmLeave("最近的学习进度尚未确认保存。\n" + error.localizedDescription, proceed: { done(nil) }, stay: stay)
                } else { done(nil) }
            }
        }
        web.callAsyncJavaScript("return window.yingkeLeaveStatus ? await window.yingkeLeaveStatus() : [];",
                                arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self = self, !self.stopped else { done(nil); return }
            switch result {
            case .success(let value):
                var items = value as? [String] ?? []
                if !self.downloads.isEmpty { items.append("正在另存的书籍音频") }
                if items.isEmpty { flush() }
                else {
                    self.confirmLeave("离开会丢弃或中止以下内容。\n" + items.joined(separator: "\n"), proceed: flush, stay: stay)
                }
            case .failure(let error):
                self.confirmLeave("学习库状态暂时无法读取。\n" + error.localizedDescription, proceed: flush, stay: stay)
            }
        }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        siteWindow?.close()
        siteWindow = nil
        web?.uiDelegate = nil
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "studyWeb")
        for download in downloads.values { download.cancel { _ in } }
        downloads.removeAll()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "openLibrary")
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "studyPractice")
        web?.stopLoading()
        web?.navigationDelegate = nil
        web?.removeFromSuperview()
        web = nil
        let worker = server
        server = nil
        if worker?.isRunning == true { worker?.terminate() }
    }
}

/// A remote course gets a fresh WebKit configuration. Its page world has no
/// message handlers. The subtitle script alone can ask for local translations.
private final class StudyCaptionNoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class StudySiteWindow: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    struct Site: Decodable {
        let title: String
        let url: String
    }
    static let modes = ["off", "zh", "en", "dual"]
    static func allowed(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", url.user == nil, url.password == nil,
              url.port == nil || url.port == 443, let host = url.host?.lowercased(),
              host.contains("."), host.last != ".", !host.contains(":"), !host.contains("%"),
              let suffix = host.split(separator: ".").last,
              suffix.contains(where: { $0.isLetter }),
              !["localhost","local","internal","lan","home","arpa"].contains(String(suffix)) else { return false }
        return true
    }

    private let window = NSWindow(contentRect: NSRect(x: 0,y: 0,width: 1180,height: 760),
                                  styleMask: [.titled,.closable,.resizable,.miniaturizable], backing: .buffered, defer: false)
    private let web: WKWebView
    private let captionWorld = WKContentWorld.world(name: "StudioStudyCaptionOverlay")
    private let key: String
    private let endpoint: URL
    private let running: () -> Bool
    private let transport: URLSession
    private let origin = NSTextField(labelWithString: "")
    private let status = NSTextField(wrappingLabelWithString: "")
    private let back = NSButton(title: "后退", target: nil, action: nil)
    private let forward = NSButton(title: "前进", target: nil, action: nil)
    private let reload = NSButton(title: "刷新", target: nil, action: nil)
    private let external = NSButton(title: "用浏览器打开", target: nil, action: nil)
    private let subtitles = NSSegmentedControl(labels: ["原文","译中","译英","双语"], trackingMode: .selectOne, target: nil, action: nil)
    private var mode = "off"
    private var childFrames: [WKFrameInfo] = []
    private var retry: URL?
    private var generation = 0
    private var pending: [UUID:URLSessionDataTask] = [:]
    private(set) var closed = false

    init(script: String?, endpoint: URL, key: String, running: @escaping () -> Bool) {
        self.endpoint = endpoint
        self.key = key
        self.running = running
        let net = URLSessionConfiguration.ephemeral
        net.connectionProxyDictionary = [:]
        net.httpShouldSetCookies = false
        net.httpCookieStorage = nil
        net.urlCache = nil
        transport = URLSession(configuration: net, delegate: StudyCaptionNoRedirect(), delegateQueue: .main)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        if let script, !script.isEmpty {
            let code = """
            (async () => {
              if (location.protocol !== "https:") return;
              const local = window.webkit.messageHandlers.studyCaption;
              const bridge = async (text, target) => await local.postMessage({text, target});
              (\(script))(bridge);
              const refresh = async () => globalThis.studioCaptionMode?.(await local.postMessage({ready:true}));
              window.addEventListener("pageshow", e => { if (e.persisted) refresh().catch(()=>{}); });
              await refresh();
            })().catch(()=>{});
            """
            let controller = web.configuration.userContentController
            controller.addScriptMessageHandler(self, contentWorld: captionWorld, name: "studyCaption")
            controller.addUserScript(WKUserScript(source: code, injectionTime: .atDocumentEnd,
                                                  forMainFrameOnly: false, in: captionWorld))
        } else {
            subtitles.isEnabled = false
        }
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 805, height: 525)
        window.title = "学习 · 洗小土影视工作台"
        window.appearance = NSAppearance(named: .darkAqua)
        let host = NSView()
        window.contentView = host
        let bar = NSStackView(views: [back,forward,reload,origin,subtitles,external])
        bar.spacing = 9
        bar.orientation = .horizontal
        origin.lineBreakMode = .byTruncatingMiddle
        origin.textColor = .secondaryLabelColor
        origin.font = .systemFont(ofSize: 12)
        origin.setContentHuggingPriority(.defaultLow, for: .horizontal)
        origin.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        for (button,action) in [(back,#selector(goBack)),(forward,#selector(goForward)),
                                (reload,#selector(retryPage)),(external,#selector(openExternal))] {
            button.target = self
            button.action = action
            button.bezelStyle = .rounded
        }
        subtitles.target = self
        subtitles.action = #selector(changeMode)
        subtitles.selectedSegment = 0
        subtitles.segmentStyle = .rounded
        subtitles.setAccessibilityLabel("网页字幕")
        subtitles.toolTip = "翻译网页提供的中英文字幕。视频没有可读取的字幕时不会自动识别语音。"
        for item in [web as NSView,bar,status] {
            item.translatesAutoresizingMaskIntoConstraints = false
            host.addSubview(item)
        }
        status.alignment = .center
        status.isHidden = true
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: 15)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo:host.leadingAnchor,constant:14),
            bar.trailingAnchor.constraint(equalTo:host.trailingAnchor,constant:-14),
            bar.topAnchor.constraint(equalTo:host.topAnchor,constant:5),
            bar.heightAnchor.constraint(equalToConstant:34),
            web.topAnchor.constraint(equalTo:bar.bottomAnchor,constant:5),
            web.bottomAnchor.constraint(equalTo:host.bottomAnchor),
            web.leadingAnchor.constraint(equalTo:host.leadingAnchor),
            web.trailingAnchor.constraint(equalTo:host.trailingAnchor),
            status.centerXAnchor.constraint(equalTo:host.centerXAnchor),
            status.centerYAnchor.constraint(equalTo:host.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo:host.widthAnchor,multiplier:0.82)
        ])
        NotificationCenter.default.addObserver(self,selector:#selector(refreshLanguage),name:Notification.Name("StudioInterfaceLanguageChanged"),object:nil)
        refreshLanguage()
        window.center()
    }

    private var english: Bool { UserDefaults.standard.string(forKey:"studioInterfaceLanguage") == "en" }

    @objc private func refreshLanguage() {
        back.title = english ? "Back" : "后退"
        forward.title = english ? "Forward" : "前进"
        external.title = english ? "Open in Browser" : "用浏览器打开"
        let labels = english ? ["Original","Chinese","English","Bilingual"] : ["原文","译中","译英","双语"]
        for (i,label) in labels.enumerated() { subtitles.setLabel(label,forSegment:i) }
        subtitles.setAccessibilityLabel(english ? "Web captions" : "网页字幕")
        subtitles.toolTip = english ? "Translates existing captions on this Mac. Audio transcription is unavailable." : "翻译网页提供的中英文字幕。视频没有可读取的字幕时不会自动识别语音。"
        subtitles.invalidateIntrinsicContentSize()
        refreshToolbar()
    }

    func show(_ location: URL, title: String, mode: String) {
        guard !closed, Self.allowed(location) else { return }
        self.mode = subtitles.isEnabled && Self.modes.contains(mode) ? mode : "off"
        subtitles.selectedSegment = Self.modes.firstIndex(of:self.mode) ?? 0
        window.title = title + (english ? " · Study" : " · 学习")
        window.makeKeyAndOrderFront(nil)
        navigate(location)
    }

    private func navigate(_ url: URL) {
        guard !closed, Self.allowed(url) else { return }
        retry = url
        origin.stringValue = url.host ?? ""
        status.isHidden = true
        web.isHidden = false
        web.load(URLRequest(url:url))
    }

    private func refreshToolbar() {
        back.isEnabled = web.canGoBack
        forward.isEnabled = web.canGoForward
        if let url = web.url, Self.allowed(url) { origin.stringValue = url.host ?? "" }
        reload.title = status.isHidden ? (english ? "Reload" : "刷新") : (english ? "Retry" : "重试")
    }

    private func failure() {
        web.isHidden = true
        status.stringValue = english ? "This site could not be opened. Check your connection, retry or open the site in your browser." : "暂时无法打开此网站。请检查网络后重试，或在系统浏览器中打开。"
        status.isHidden = false
        refreshToolbar()
    }

    @objc private func goBack() { if web.canGoBack { web.goBack() } }
    @objc private func goForward() { if web.canGoForward { web.goForward() } }
    @objc private func retryPage() {
        if let retry { navigate(retry) }
        else { web.reloadFromOrigin() }
    }
    @objc private func openExternal() {
        guard let url = retry ?? web.url, Self.allowed(url) else { return }
        NSWorkspace.shared.open(url)
    }
    @objc private func changeMode() {
        guard Self.modes.indices.contains(subtitles.selectedSegment) else { return }
        mode = Self.modes[subtitles.selectedSegment]
        cancelTranslations()
        applyMode(nil)
        for frame in childFrames { applyMode(frame) }
    }

    private func applyMode(_ frame: WKFrameInfo?) {
        web.callAsyncJavaScript("globalThis.studioCaptionMode?.(mode); return true;",
                                arguments:["mode":mode], in:frame, in:captionWorld) { _ in }
    }

    private func cancelTranslations() {
        generation += 1
        for task in pending.values { task.cancel() }
        pending.removeAll()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?,String?) -> Void) {
        let frame = message.frameInfo
        guard !closed, running(), message.name == "studyCaption", message.webView === web,
              message.world == captionWorld, frame.webView === web, frame.securityOrigin.protocol == "https",
              Self.allowed(web.url), Self.allowed(frame.request.url), let body = message.body as? [String:Any] else {
            replyHandler(nil,"字幕服务未就绪。"); return
        }
        if body["ready"] as? Bool == true {
            if !frame.isMainFrame {
                if childFrames.count >= 40 { childFrames.removeFirst() }
                childFrames.append(frame)
            }
            replyHandler(mode,nil)
            return
        }
        guard mode != "off", pending.count < 4, let text = body["text"] as? String,
              !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty, text.unicodeScalars.count <= 1600,
              let target = body["target"] as? String, ["zh","en"].contains(target),
              mode == "dual" || mode == target else {
            replyHandler(nil,"当前不处理此字幕。"); return
        }
        let token = UUID(), pageVersion = generation
        var request = URLRequest(url:endpoint,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:50)
        request.httpMethod = "POST"
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        request.setValue(key,forHTTPHeaderField:"X-Studio-Captions")
        request.httpShouldHandleCookies = false
        request.httpBody = try? JSONSerialization.data(withJSONObject:["text":text,"target":target])
        let task = transport.dataTask(with:request) { [weak self] data,response,_ in
            guard let self, !self.closed, pageVersion == self.generation, self.running() else {
                replyHandler(nil,"字幕请求已中止。"); return
            }
            self.pending.removeValue(forKey:token)
            guard let http = response as? HTTPURLResponse, http.url == self.endpoint,
                  let data, data.count <= 65536,
                  let content = try? JSONSerialization.jsonObject(with:data) as? [String:Any] else {
                replyHandler(nil,"本机字幕服务不可用。"); return
            }
            if (200...299).contains(http.statusCode), let translated = content["text"] as? String {
                replyHandler(translated,nil)
            } else {
                replyHandler(nil,"本机字幕翻译失败。")
            }
        }
        pending[token] = task
        task.resume()
    }

    func webView(_ page: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !closed, let url = action.request.url, !action.shouldPerformDownload else {
            decisionHandler(.cancel); return
        }
        if action.targetFrame?.isMainFrame == false && ["about:blank","about:srcdoc"].contains(url.absoluteString) {
            decisionHandler(.allow); return
        }
        guard Self.allowed(url) else { decisionHandler(.cancel); return }
        if action.targetFrame == nil {
            if action.navigationType == .linkActivated { navigate(url) }
            decisionHandler(.cancel); return
        }
        if action.targetFrame?.isMainFrame == true { retry = url }
        decisionHandler(.allow)
    }

    func webView(_ page: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField:"Content-Disposition") ?? ""
        decisionHandler(Self.allowed(response.response.url) && response.canShowMIMEType && !disposition.lowercased().hasPrefix("attachment") ? .allow : .cancel)
    }

    func webView(_ page: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        cancelTranslations()
        childFrames.removeAll()
        status.isHidden = true
        web.isHidden = false
        refreshToolbar()
    }
    func webView(_ page: WKWebView, didCommit navigation: WKNavigation!) { refreshToolbar() }
    func webView(_ page: WKWebView, didFinish navigation: WKNavigation!) {
        retry = nil
        refreshToolbar()
        applyMode(nil)
    }
    func webView(_ page: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !closed && (error as NSError).code != NSURLErrorCancelled { failure() }
    }
    func webView(_ page: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if !closed && (error as NSError).code != NSURLErrorCancelled { failure() }
    }
    func webViewWebContentProcessDidTerminate(_ page: WKWebView) { if !closed { failure() } }
    func webView(_ page: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        completionHandler(nil)
    }
    func webView(_ page: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
    func windowWillClose(_ notification: Notification) { retire() }
    func close() { if !closed { retire(); window.close() } }
    private func retire() {
        guard !closed else { return }
        closed = true
        NotificationCenter.default.removeObserver(self)
        cancelTranslations()
        transport.invalidateAndCancel()
        childFrames.removeAll()
        let controller = web.configuration.userContentController
        controller.removeScriptMessageHandler(forName:"studyCaption",contentWorld:captionWorld)
        controller.removeAllUserScripts()
        web.pauseAllMediaPlayback()
        web.stopLoading()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        web.removeFromSuperview()
        window.delegate = nil
    }
}
