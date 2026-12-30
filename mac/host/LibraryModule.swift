import AppKit
import WebKit

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class LibraryModule: NSObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply, WKScriptMessageHandler {
    let view = NSView()
    private weak var window: NSWindow?
    private let web: WKWebView
    private let server = Process()
    private let status = NSTextField(wrappingLabelWithString: "正在打开工作台…")
    private let grantKey: String
    private var origin: URL?
    private var panel: NSOpenPanel?
    private var activeRequest: URLSession?
    private var confirming = false
    private var stopped = false
    private let navigate: (String) -> Void
    var onLanguageChange: ((String) -> Void)?

    init(window: NSWindow, resources: URL, navigate: @escaping (String) -> Void) {
        self.window = window
        self.navigate = navigate
        var rng = SystemRandomNumberGenerator()
        grantKey = (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255, using: &rng)) }.joined()
        let config = WKWebViewConfiguration()
        StudioLocale.install(config, resources: resources)
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "authorizeFolder")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "authorizeFiles")
        config.userContentController.add(self, name: "openModule")
        config.userContentController.add(self, name: "studioLanguage")
        web.navigationDelegate = self
        web.underPageBackgroundColor = NSColor(srgbRed: 0.047, green: 0.052, blue: 0.10, alpha: 1)
        status.textColor = .secondaryLabelColor
        web.translatesAutoresizingMaskIntoConstraints = false
        status.translatesAutoresizingMaskIntoConstraints = false
        status.alignment = .center
        view.addSubview(web)
        view.addSubview(status)
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.topAnchor.constraint(equalTo: view.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            status.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.86)
        ])
        do {
            let data = Runtime.data("Library")
            try FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
            let pipe = Pipe()
            server.executableURL = Runtime.python
            server.currentDirectoryURL = data
            server.arguments = [resources.appendingPathComponent("server.py").path, "--data", data.path,
                                "--parent", String(ProcessInfo.processInfo.processIdentifier)]
            var environment = Runtime.environment()
            environment["STUDIO_GRANT_KEY"] = grantKey
            server.environment = environment
            server.standardOutput = pipe
            let log = data.appendingPathComponent("运行日志.txt")
            if !FileManager.default.fileExists(atPath: log.path) {
                FileManager.default.createFile(atPath: log.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: log)
            try handle.seekToEnd()
            server.standardError = handle
            server.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    guard let self, !self.stopped else { return }
                    self.origin = nil
                    self.showError("本地素材服务已停止。请切换模块后重新打开本地素材。")
                }
            }
            try server.run()
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                var bytes = Data()
                while bytes.count < 4096 && !bytes.contains(10) {
                    let chunk = pipe.fileHandleForReading.availableData
                    if chunk.isEmpty { break }
                    bytes.append(chunk)
                }
                let line = String(decoding: bytes.prefix { $0 != 10 }, as: UTF8.self)
                DispatchQueue.main.async {
                    guard let self, !self.stopped, self.server.isRunning else { return }
                    guard let url = URL(string: line), url.scheme == "http", url.host == "127.0.0.1",
                          url.port != nil, url.path == "/launch", url.user == nil, url.password == nil,
                          URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(where: {
                              $0.name == "k" && !($0.value ?? "").isEmpty
                          }) == true else {
                        self.showError("无法连接本地素材服务。")
                        return
                    }
                    self.origin = url
                    self.web.load(URLRequest(url: url))
                }
            }
        } catch {
            showError("素材检索无法启动。 " + error.localizedDescription)
        }
    }

    private func showError(_ message: String) {
        status.stringValue = message
        status.isHidden = false
        web.isHidden = true
    }

    private func local(_ url: URL?) -> Bool {
        guard let url, let origin, !stopped, server.isRunning else { return false }
        return url.scheme == "http" && url.host == "127.0.0.1" && url.port == origin.port
            && url.user == nil && url.password == nil
    }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        let source = message.frameInfo.securityOrigin
        return message.webView === web && message.frameInfo.isMainFrame
            && source.protocol == "http" && source.host == "127.0.0.1"
            && source.port == origin?.port && local(web.url) && local(message.frameInfo.request.url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(local(action.request.url) ? .allow : .cancel)
    }

    private var isLibraryPage: Bool {
        guard let url = web.url, local(url) else { return false }
        return ["", "/", "/index.html"].contains(url.path)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === web, isLibraryPage else { return }
        status.isHidden = true
        // Synchronize after the page has installed its settings listeners.
        StudioLocale.updateWeb(in: web)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !stopped && (error as NSError).code != NSURLErrorCancelled {
            showError("本地素材页面未能载入。 " + error.localizedDescription)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "studioLanguage" {
            guard trusted(message), message.world == .page, message.frameInfo.webView === web,
                  isLibraryPage, let code = message.body as? String, ["zh","en"].contains(code) else { return }
            onLanguageChange?(code)
            return
        }
        guard message.name == "openModule", trusted(message),
              let target = message.body as? String,
              ["Sound", "Study", "Board", "Canvas", "Film", "Atelier", "Interactive"].contains(target) else { return }
        navigate(target)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard ["authorizeFolder", "authorizeFiles"].contains(message.name),
              message.body is NSNull, trusted(message), let window else {
            replyHandler(nil, "请在本地素材页面选择文件或文件夹。")
            return
        }
        guard panel == nil, !confirming, activeRequest == nil, window.attachedSheet == nil else {
            replyHandler(NSNull(), nil)
            return
        }
        let files = message.name == "authorizeFiles"
        let picker = NSOpenPanel()
        picker.title = files ? "选择要添加的本地文件" : "选择要自动检索的素材文件夹"
        #if STUDIOQA
        if let fixture = ProcessInfo.processInfo.environment["STUDIO_QA_FIXTURE"] {
            picker.directoryURL = URL(fileURLWithPath: fixture, isDirectory: true)
        }
        #endif
        picker.message = files ? "可一次选取最多 200 个文件。仅会添加选中的文件，所在文件夹不会获得授权。" :
            "授权后将自动检索所选文件夹及其子文件夹，索引保存在本机。可在「本地素材」随时暂停或撤销授权。"
        picker.prompt = files ? "选择文件" : "选择此文件夹"
        picker.canChooseFiles = files
        picker.canChooseDirectories = !files
        picker.canCreateDirectories = false
        picker.allowsMultipleSelection = files
        picker.resolvesAliases = false
        panel = picker
        picker.beginSheetModal(for: window) { [weak self] result in
            self?.panel = nil
            guard let self, result == .OK, self.trusted(message) else {
                replyHandler(NSNull(), nil)
                return
            }
            self.confirm(picker.urls, files: files, message: message, replyHandler: replyHandler)
        }
    }

    private func confirm(_ selected: [URL], files: Bool, message: WKScriptMessage,
                         replyHandler: @escaping (Any?, String?) -> Void) {
        guard let window, let origin, !selected.isEmpty, selected.allSatisfy({ $0.isFileURL }),
              files || selected.count == 1,
              let endpoint = URL(string: files ? "/native/files" : "/native/grant", relativeTo: origin)?.absoluteURL else {
            replyHandler(NSNull(), nil)
            return
        }
        if files && selected.count > 200 {
            replyHandler(["error": "一次最多添加 200 个文件，请分批选择。"], nil)
            return
        }
        let paths = selected.map { $0.standardizedFileURL.path }
        let confirmation = NSAlert()
        confirmation.messageText = files ? "允许工作台添加这 \(paths.count) 个文件？" : "允许工作台自动检索此文件夹？"
        if files {
            confirmation.informativeText = "仅添加下列文件，不检索同目录中的其他内容。取消将放弃整批选择。"
            let scroller = NSScrollView(frame: NSRect(x: 0, y: 0, width: 515,
                height: min(260, max(84, 44 * paths.count))))
            scroller.borderType = .bezelBorder
            scroller.hasVerticalScroller = true
            scroller.autohidesScrollers = true
            let document = NSTextView(frame: NSRect(origin: .zero, size: scroller.contentSize))
            document.isEditable = false
            document.isSelectable = true
            document.isHorizontallyResizable = false
            document.isVerticallyResizable = true
            document.minSize = NSSize(width: 0, height: scroller.contentSize.height)
            document.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
            document.autoresizingMask = [.width]
            document.textContainerInset = NSSize(width: 6, height: 6)
            document.textContainer?.widthTracksTextView = true
            document.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
            document.string = paths.enumerated().map { "\($0.offset + 1). " + $0.element }.joined(separator: "\n\n")
            document.setAccessibilityLabel("本次添加的完整文件路径")
            scroller.documentView = document
            confirmation.accessoryView = scroller
        } else {
            confirmation.informativeText = paths[0] + "\n\n包括子文件夹。索引仅保存在本机，你可以随时移除授权。"
        }
        let cancel = confirmation.addButton(withTitle: "取消")
        let allow = confirmation.addButton(withTitle: files ? "仅添加所选文件" : "允许自动检索")
        allow.keyEquivalent = ""
        cancel.keyEquivalent = "\r"
        confirmation.window.defaultButtonCell = cancel.cell as? NSButtonCell
        confirming = true
        confirmation.beginSheetModal(for: window) { [weak self] response in
            self?.confirming = false
            guard let self, response == .alertSecondButtonReturn, self.trusted(message) else {
                replyHandler(NSNull(), nil)
                return
            }
            let body: [String:Any] = files ? ["paths": paths] : ["path": paths[0]]
            self.grant(body, at: endpoint, message: message, replyHandler: replyHandler)
        }
    }

    private func grant(_ body: [String:Any], at endpoint: URL, message: WKScriptMessage,
                       replyHandler: @escaping (Any?, String?) -> Void) {
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue(self.grantKey, forHTTPHeaderField: "X-Studio-Grant")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        let session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: .main)
        self.activeRequest = session
        session.dataTask(with: request) { [weak self] data, response, _ in
            defer {
                self?.activeRequest?.finishTasksAndInvalidate()
                self?.activeRequest = nil
            }
            guard let self, self.trusted(message), response?.url == endpoint, let data,
                  let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                replyHandler(["error": "无法保存素材授权，请重试。"], nil)
                return
            }
            replyHandler(answer, nil)
        }.resume()
    }

    func showHome() {
        guard local(web.url), !web.isLoading, !confirming, panel == nil, activeRequest == nil else { return }
        web.evaluateJavaScript("""
        if (!document.querySelector('dialog[open]')) {
            document.querySelector('#tabs [data-tab="stage"]')?.click();
        }
        """, completionHandler: nil)
    }

    func prepareToLeave(_ done: @escaping (String?) -> Void) {
        if activeRequest != nil { done("正在保存素材授权，请稍后再试。") }
        else if panel != nil || confirming { done("请先完成素材选择或取消。") }
        else { done(nil) }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        onLanguageChange = nil
        origin = nil
        panel?.cancel(nil)
        activeRequest?.invalidateAndCancel()
        web.configuration.userContentController.removeAllScriptMessageHandlers()
        web.navigationDelegate = nil
        web.stopLoading()
        web.pauseAllMediaPlayback()
        server.terminationHandler = nil
        if server.isRunning { server.terminate() }
    }
}
