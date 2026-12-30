import AppKit
import WebKit

final class FilmModule: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    let view = NSView()
    private weak var window: NSWindow?
    private let resources: URL
    private let dataDirectory: URL
    private let onPractice: (URL) -> Void
    private var web: WKWebView?
    private var server: Process?
    private var launchURL: URL?
    private var ready = false
    private var stopped = false
    private let status = NSTextField(wrappingLabelWithString: "正在打开电影片库…")

    init(window: NSWindow, resources: URL, dataDirectory: URL? = nil, onPractice: @escaping (URL) -> Void) {
        self.window = window
        self.resources = resources
        self.onPractice = onPractice
        self.dataDirectory = dataDirectory ?? Runtime.data("Film")
        super.init()
        let configuration = WKWebViewConfiguration()
        Runtime.addAmbient(to: configuration, resources: resources)
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        if #available(macOS 12.3, *) { configuration.preferences.isElementFullscreenEnabled = true }
        configuration.userContentController.add(self, name: "filmBridge")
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
        do { try startServer() } catch { showError("电影片库无法启动。\n" + error.localizedDescription) }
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
        worker.arguments = ["-B",resources.appendingPathComponent("server.py").path, "--data", dataDirectory.path,
                            "--parent", String(ProcessInfo.processInfo.processIdentifier)]
        worker.environment = Runtime.environment()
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
                self.showError("本地拉片服务已停止。可切换后重新打开拉片。")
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
                    self.showError("拉片服务未能载入，切换后可重新打开拉片。")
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
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        status.isHidden = true
        webView.isHidden = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showError("拉片页面无法载入。\n" + error.localizedDescription) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        if !stopped, let url = launchURL, server?.isRunning == true { webView.load(URLRequest(url: url)) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard !stopped, let window = window, frame.isMainFrame, local(frame.request.url) else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.title = "选择剧本、字幕或拉片项目"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = false
        panel.beginSheetModal(for: window) { choice in
            guard choice == .OK, let url = panel.url,
                  !url.pathComponents.contains(where: { $0.contains("别动") }),
                  (try? url.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile) == true else {
                completionHandler(nil); return
            }
            completionHandler([url])
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if Runtime.handleLibrary(message, in: web, origin: launchURL) { return }
        guard !stopped, message.name == "filmBridge", message.frameInfo.isMainFrame,
              local(message.frameInfo.request.url), let raw = message.body as? String else { return }
        if raw == "cineviz" { CineVizPanel.shared.present(); return }
        if raw == "choose" { Runtime.openLibrary?(); return }
        if raw == "folder" {
            NSWorkspace.shared.open(dataDirectory.appendingPathComponent("导出"))
            return
        }
        if raw.hasPrefix("copy:") {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(String(raw.dropFirst(5)),forType:.string)
            return
        }
        if raw.hasPrefix("show:") {
            let file = dataDirectory.appendingPathComponent("导出").appendingPathComponent(String(raw.dropFirst(5))).standardizedFileURL.resolvingSymlinksInPath()
            if file.deletingLastPathComponent().path == dataDirectory.appendingPathComponent("导出").standardizedFileURL.resolvingSymlinksInPath().path {
                NSWorkspace.shared.activateFileViewerSelecting([file])
            }
            return
        }
        let path = URL(fileURLWithPath: raw).standardizedFileURL.resolvingSymlinksInPath()
        let exercises = dataDirectory.appendingPathComponent("导出").standardizedFileURL.resolvingSymlinksInPath()
        guard path.pathExtension == "jingxu", path.deletingLastPathComponent().path == exercises.path,
              (try? path.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return }
        onPractice(path)
    }

    private func confirmLeave(_ message: String, proceed: @escaping () -> Void, stay: @escaping () -> Void) {
        guard let window = window, window.attachedSheet == nil else { stay(); return }
        let alert = NSAlert()
        alert.messageText = "离开拉片？"
        alert.informativeText = message
        alert.addButton(withTitle: "留在拉片")
        alert.addButton(withTitle: "离开")
        alert.beginSheetModal(for: window) { choice in
            if choice == .alertSecondButtonReturn { proceed() } else { stay() }
        }
    }

    func prepareToLeave(_ done: @escaping (String?) -> Void) {
        guard !stopped, let web = web, ready, server?.isRunning == true else { done(nil); return }
        if window?.attachedSheet != nil { done("请先完成当前对话框中的操作。"); return }
        let stay = { done("已留在拉片。") }
        func flush() {
            web.callAsyncJavaScript("if (window.filmFlush) await window.filmFlush(); return true;",
                                    arguments: [:], in: nil, in: .page) { [weak self] result in
                if case .failure(let error) = result, let self = self, !self.stopped {
                    self.confirmLeave("最近的拉片记录尚未确认保存。\n" + error.localizedDescription, proceed: { done(nil) }, stay: stay)
                } else { done(nil) }
            }
        }
        web.callAsyncJavaScript("return window.filmLeaveStatus ? await window.filmLeaveStatus() : [];",
                                arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self = self, !self.stopped else { done(nil); return }
            switch result {
            case .success(let value):
                let items = value as? [String] ?? []
                if items.isEmpty { flush() }
                else {
                    self.confirmLeave("离开会丢弃或中止以下内容。\n" + items.joined(separator: "\n"), proceed: flush, stay: stay)
                }
            case .failure(let error):
                self.confirmLeave("电影片库状态暂时无法读取。\n" + error.localizedDescription, proceed: flush, stay: stay)
            }
        }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "openLibrary")
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "filmBridge")
        web?.stopLoading()
        web?.navigationDelegate = nil
        web?.uiDelegate = nil
        web?.removeFromSuperview()
        web = nil
        let worker = server
        server = nil
        if worker?.isRunning == true { worker?.terminate() }
    }
}

// Independent browser. Never attach the local filmBridge to third-party content.
final class CineVizPanel: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    static let shared = CineVizPanel()
    let web = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    private let window = NSWindow(contentRect: NSRect(x:0,y:0,width:1280,height:810),
                                  styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    private let status = NSTextField(labelWithString:"cineviz.top")
    private let home = URL(string:"https://cineviz.top/")!
    override init() {
        super.init()
        window.title = "CineViz · 工作台"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width:780,height:520)
        window.center()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        let bar = NSStackView()
        bar.spacing = 8
        for (name,sel) in [("‹ 返回",#selector(back)),("工作台",#selector(top)),("指南",#selector(guide)),("刷新",#selector(retry)),("用浏览器打开",#selector(external))] {
            bar.addArrangedSubview(NSButton(title:name,target:self,action:sel))
        }
        status.lineBreakMode = .byTruncatingTail
        status.setContentCompressionResistancePriority(.defaultLow, for:.horizontal)
        bar.addArrangedSubview(status)
        let body = window.contentView!
        for v in [bar as NSView,web] { v.translatesAutoresizingMaskIntoConstraints=false;body.addSubview(v) }
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo:body.leadingAnchor,constant:12),bar.topAnchor.constraint(equalTo:body.topAnchor),
            bar.heightAnchor.constraint(equalToConstant:43),bar.trailingAnchor.constraint(lessThanOrEqualTo:body.trailingAnchor,constant:-8),
            web.topAnchor.constraint(equalTo:bar.bottomAnchor),web.leadingAnchor.constraint(equalTo:body.leadingAnchor),
            web.trailingAnchor.constraint(equalTo:body.trailingAnchor),web.bottomAnchor.constraint(equalTo:body.bottomAnchor)])
    }
    func present() {
        window.makeKeyAndOrderFront(nil)
        if web.url == nil { top() }
    }
    @objc func top() { web.load(URLRequest(url:home)) }
    @objc func guide() { web.load(URLRequest(url:home.appendingPathComponent("guide/"))) }
    @objc func back() { if web.canGoBack { web.goBack() } }
    @objc func retry() { if web.url == nil { top() } else { web.reload() } }
    @objc func external() { NSWorkspace.shared.open(allowed(web.url) ? web.url! : home) }
    private func allowed(_ url: URL?) -> Bool { url?.scheme=="https" && url?.host=="cineviz.top" && (url?.port ?? 443)==443 }
    func webView(_ w:WKWebView, decidePolicyFor a:WKNavigationAction, decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let u=a.request.url, allowed(u) || u.absoluteString.hasPrefix("blob:https://cineviz.top/") else {
            decisionHandler(.cancel)
            if a.navigationType == .linkActivated, let url=a.request.url, url.scheme=="https" {
                let alert=NSAlert()
                alert.messageText="在浏览器访问外部链接？"
                alert.informativeText=url.absoluteString
                alert.addButton(withTitle:"取消");alert.addButton(withTitle:"打开")
                alert.beginSheetModal(for:window){ if $0 == .alertSecondButtonReturn { NSWorkspace.shared.open(url) } }
            }
            return
        }
        if a.shouldPerformDownload { decisionHandler(.download) }
        else if a.targetFrame == nil { decisionHandler(.cancel);w.load(a.request) }
        else { decisionHandler(.allow) }
    }
    func webView(_ w:WKWebView, decidePolicyFor r:WKNavigationResponse, decisionHandler:@escaping(WKNavigationResponsePolicy)->Void) {
        let header=(r.response as? HTTPURLResponse)?.value(forHTTPHeaderField:"Content-Disposition") ?? ""
        decisionHandler(!r.canShowMIMEType || header.lowercased().contains("attachment") ? .download : .allow)
    }
    func webView(_ w:WKWebView,navigationAction:WKNavigationAction,didBecome d:WKDownload){d.delegate=self}
    func webView(_ w:WKWebView,navigationResponse:WKNavigationResponse,didBecome d:WKDownload){d.delegate=self}
    func download(_ d:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void){
        let panel=NSSavePanel()
        panel.nameFieldStringValue=(suggestedFilename as NSString).lastPathComponent
        panel.beginSheetModal(for:window){ completionHandler($0 == .OK ? panel.url : nil) }
    }
    func download(_ d:WKDownload,didFailWithError error:Error,resumeData:Data?){status.stringValue=error.localizedDescription}
    func downloadDidFinish(_ d:WKDownload){status.stringValue="下载完成"}
    func webView(_ w:WKWebView, runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void) {
        guard frame.isMainFrame, allowed(w.url) else {completionHandler(nil);return}
        let panel=NSOpenPanel()
        panel.title="选择交给 CineViz 在线版的文件 · 项目可能在云端留存"
        panel.allowsMultipleSelection=parameters.allowsMultipleSelection
        panel.canChooseDirectories=false
        panel.beginSheetModal(for:window){ choice in
            guard choice == .OK, panel.urls.allSatisfy({url in !url.resolvingSymlinksInPath().pathComponents.contains(where:{$0.contains("别动")})}) else {completionHandler(nil);return}
            completionHandler(panel.urls)
        }
    }
    func webView(_ w:WKWebView,runJavaScriptAlertPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping()->Void){
        let alert=NSAlert();alert.messageText="CineViz";alert.informativeText=message;alert.beginSheetModal(for:window){_ in completionHandler()}
    }
    func webView(_ w:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void){
        let alert=NSAlert();alert.messageText="CineViz";alert.informativeText=message
        alert.addButton(withTitle:"确定");alert.addButton(withTitle:"取消")
        alert.beginSheetModal(for:window){completionHandler($0 == .alertFirstButtonReturn)}
    }
    func webView(_ w:WKWebView,didFinish navigation:WKNavigation!){status.stringValue="cineviz.top  ·  在线项目可能在云端留存"}
    func webView(_ w:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        if (error as NSError).code != NSURLErrorCancelled { status.stringValue=error.localizedDescription+" · 可用浏览器打开" }
    }
}
