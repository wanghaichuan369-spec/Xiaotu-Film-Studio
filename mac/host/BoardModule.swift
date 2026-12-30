import AppKit
import WebKit
import Darwin
import UniformTypeIdentifiers

private let title = "分镜工作室"
private let documentTypes: Set<String> = ["txt","md","markdown","doc","docx","pdf","rtf","fdx","fountain","jingxu"]
private let imageTypes: Set<String> = ["png","jpg","jpeg","webp","heic","heif","tif","tiff","bmp","avif"]
private let protection = try! NSRegularExpression(pattern: "别[\\s_-]*[动動]|別[\\s_-]*[动動]|不要[\\s_-]*[动動]|勿[\\s_-]*[动動]|do[\\s_-]*not[\\s_-]*touch", options: .caseInsensitive)

private func protectedLocation(_ url: URL) -> Bool {
    guard url.isFileURL else { return true }
    return url.pathComponents.contains { component in
        let name = component.precomposedStringWithCompatibilityMapping
        return component == ".." || protection.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil
    }
}

private func physicalLocation(_ url: URL, newLeaf: Bool = false) -> Bool {
    guard !protectedLocation(url) else { return false }
    var current = URL(fileURLWithPath: "/")
    let components = Array(url.pathComponents.dropFirst())
    for (index, component) in components.enumerated() {
        current.appendPathComponent(component)
        if newLeaf && index == components.count - 1 && !FileManager.default.fileExists(atPath: current.path) { break }
        guard let values = try? current.resourceValues(forKeys: [.isSymbolicLinkKey,.isAliasFileKey]),
              values.isSymbolicLink != true, values.isAliasFile != true else { return false }
    }
    return true
}

private let dragBridge = """
(() => {
  let draggingFiles = false;
  function isFileDrag(e) { return e.isTrusted && Array.from(e.dataTransfer?.types || []).includes('Files'); }
  document.addEventListener('dragenter', e => {
    if (isFileDrag(e) && !draggingFiles) {
      draggingFiles = true;
      window.webkit.messageHandlers.files.postMessage({ kind: 'finder-enter' });
    }
  }, true);
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) draggingFiles = false; }, true);
  document.addEventListener('drop', e => {
    draggingFiles = false;
    if (!isFileDrag(e)) return;
    e.preventDefault();
    const names = Array.from(e.dataTransfer.files || [], file => file.name);
    window.webkit.messageHandlers.files.postMessage({ kind: 'finder-drop', names });
  }, true);
  function ready() {
    if (!document.querySelector('#preview, [data-stage-ready]') || typeof window.boardPicked !== 'function') return false;
    window.webkit.messageHandlers.files.postMessage({ kind: 'ready' });
    return true;
  }
  if (!ready()) {
    const observer = new MutationObserver(() => { if (ready()) observer.disconnect(); });
    observer.observe(document, { childList: true, subtree: true });
  }
})();
"""

private struct SaveDestination {
    let stage: URL
    let target: URL
    let overwrite: Bool
}

final class BoardModule: NSObject, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler, NSOpenSavePanelDelegate {
    private unowned let window: NSWindow
    private let resources: URL
    var view: NSView { web }
    private var web: WKWebView!
    private var status: NSTextField!
    private var server: Process?
    private var launchURL: URL?
    private var log: FileHandle?
    private var closing = false
    private var ready = false
    private var importing = false
    private var pending: [URL] = []
    private var lastDrag: (change: Int, urls: [URL])?
    private var destinations: [ObjectIdentifier: SaveDestination] = [:]
    private var panelOpening = false

    init(window: NSWindow, resources: URL, dataDirectory: URL? = nil) {
        self.window = window
        self.resources = resources
        super.init()
        let config = WKWebViewConfiguration()
        Runtime.addAmbient(to: config, resources: resources)
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "files")
        config.userContentController.add(self, name: "openLibrary")
        config.userContentController.add(self, name: "external")
        config.userContentController.addUserScript(WKUserScript(source: dragBridge, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        status = NSTextField(wrappingLabelWithString:"正在打开本机分镜工程…")
        status.font = .systemFont(ofSize:16)
        status.textColor = .secondaryLabelColor
        status.alignment = .center
        status.translatesAutoresizingMaskIntoConstraints = false
        web.addSubview(status)
        NSLayoutConstraint.activate([status.centerXAnchor.constraint(equalTo:web.centerXAnchor),status.centerYAnchor.constraint(equalTo:web.centerYAnchor),status.widthAnchor.constraint(lessThanOrEqualTo:web.widthAnchor,multiplier:0.82)])
        do {
            let support = dataDirectory ?? Runtime.data("Board")
            try FileManager.default.createDirectory(at:support,withIntermediateDirectories:true)
            let logURL = support.appendingPathComponent("运行日志.txt")
            if !FileManager.default.fileExists(atPath:logURL.path) { FileManager.default.createFile(atPath:logURL.path,contents:nil) }
            log = try FileHandle(forWritingTo:logURL)
            try log?.seekToEnd()
            startServer(in:support, interpreters:[Runtime.python.path])
        } catch { showStatus("无法打开工程目录。\n" + error.localizedDescription) }
    }

    private func showStatus(_ message: String) {
        status.stringValue = message
        status.isHidden = false
    }

    private func startServer(in directory: URL, interpreters: [String]) {
        guard !closing else { return }
        guard let interpreter = interpreters.first else {
            showStatus("本地分镜服务启动失败。请查看工程目录内的运行日志。")
            return
        }
        let others = Array(interpreters.dropFirst())
        guard FileManager.default.isExecutableFile(atPath:interpreter) else { startServer(in:directory,interpreters:others); return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath:interpreter)
        process.arguments = [resources.appendingPathComponent("server.py").path,"--data",directory.path,"--parent",String(ProcessInfo.processInfo.processIdentifier)]
        process.environment = Runtime.environment()
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = log
        process.currentDirectoryURL = directory
        process.terminationHandler = { [weak self] ended in
            // A killed service cannot reap its children. Its group ID is its own PID.
            let pid = ended.processIdentifier
            if pid > 1, getpgid(pid) == -1, errno == ESRCH { kill(-pid, SIGKILL) }
            DispatchQueue.main.async {
                guard let self = self, self.server === ended, !self.closing else { return }
                if self.launchURL == nil { self.startServer(in:directory,interpreters:others) }
                else { self.showStatus("本地分镜服务已停止。请重新打开分镜。") }
            }
        }
        server = process
        do { try process.run() } catch { startServer(in:directory,interpreters:others); return }
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            let handle = pipe.fileHandleForReading
            var line = Data()
            while line.count < 4096 && !line.contains(10) {
                let chunk = handle.availableData
                if chunk.isEmpty { break }
                line.append(chunk)
            }
            let text = String(decoding:line.prefix(while: { $0 != 10 }),as:UTF8.self)
            guard let url = URL(string:text), url.scheme == "http", url.host == "127.0.0.1", url.port != nil,
                  url.path == "/launch", URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.contains(where: { $0.name == "k" && !($0.value ?? "").isEmpty }) == true else { return }
            DispatchQueue.main.async {
                guard let self = self, self.server === process, process.isRunning else { return }
                self.launchURL = url
                self.web.load(URLRequest(url:url))
            }
        }
    }

    private func local(_ url: URL?) -> Bool {
        guard let u = url, let launch = launchURL else { return false }
        return u.scheme == launch.scheme && u.host == launch.host && u.port == launch.port && u.user == nil && u.password == nil
    }

    private func inform(_ message: String) {
        if ready {
            web.callAsyncJavaScript("window.boardError(message)",arguments:["message":message],in:nil,in:.page,completionHandler:nil)
        } else if !closing {
            let alert = NSAlert()
            alert.messageText = message
            alert.beginSheetModal(for:window)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if Runtime.handleLibrary(message, in: web, origin: launchURL) { return }
        guard !closing, message.webView === web, message.frameInfo.isMainFrame, local(message.frameInfo.request.url) else { return }
        if message.name == "external" {
            if let text = message.body as? String, let url = URL(string:text) { openWebLink(url) }
            return
        }
        guard let body = message.body as? [String:Any], let kind = body["kind"] as? String else { return }
        switch kind {
        case "ready":
            ready = true
            status.isHidden = true
            nextInput()
        case "finder-enter":
            lastDrag = finderPasteboard()
        case "finder-drop":
            let current = finderPasteboard()
            let names = body["names"] as? [String] ?? []
            let urls = current.urls.isEmpty && lastDrag?.change == current.change ? lastDrag?.urls ?? [] : current.urls
            lastDrag = nil
            guard names.count == 1, urls.count == 1, urls[0].lastPathComponent == names[0] else {
                inform("请从访达一次拖入一个已存储的文件。"); return
            }
            receive(urls[0])
        case "script","image": choose(kind)
        default: break
        }
    }

    private func finderPasteboard() -> (change: Int, urls: [URL]) {
        let board = NSPasteboard(name:.drag)
        let urls = (board.pasteboardItems ?? []).compactMap { item -> URL? in
            guard let value = item.string(forType:.fileURL), let u = URL(string:value), u.isFileURL else { return nil }
            if let host = u.host, !host.isEmpty && host != "localhost" { return nil }
            return u
        }
        return (board.changeCount, urls)
    }

    private func choose(_ kind: String) {
        guard !panelOpening else { return }
        let panel = NSOpenPanel()
        panel.delegate = self
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = false
        let extensions = kind == "image" ? imageTypes : documentTypes
        panel.allowedContentTypes = extensions.compactMap { UTType(filenameExtension:$0) }
        panel.title = kind == "image" ? "选择分镜画稿" : "打开剧本或分镜工程"
        panelOpening = true
        panel.beginSheetModal(for:window) { [weak self] result in
            self?.panelOpening = false
            if result == .OK, let url = panel.url { self?.receive(url) }
        }
    }

    func panel(_ sender: Any, shouldEnable url: URL) -> Bool { !protectedLocation(url) }

    func panel(_ sender: Any, validate url: URL) throws {
        guard physicalLocation(url, newLeaf:!(sender is NSOpenPanel)) else {
            throw NSError(domain:"JingXu",code:1,userInfo:[NSLocalizedDescriptionKey:"此位置受保护或含有链接，请重新选择。"])
        }
    }

    func openDocument() { choose("script") }

    var didFinishOpening: (() -> Void)?

    func open(urls: [URL]) {
        if urls.count == 1 { receive(urls[0]); return }
        if urls.allSatisfy({ $0.pathExtension.lowercased() == "jingxu" }) { for url in urls { receive(url) } }
        else { inform("请一次打开一个剧本。") }
    }

    private func receive(_ url: URL) {
        let ext = url.pathExtension.lowercased()
        guard documentTypes.contains(ext) || imageTypes.contains(ext) else { inform("请选择剧本、分镜工程或支持的画稿文件。"); return }
        guard physicalLocation(url), (try? url.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile) == true else {
            inform("已跳过受保护的位置、链接或文件夹。"); return
        }
        pending.append(url)
        window.makeKeyAndOrderFront(nil)
        nextInput()
    }

    private func nextInput() {
        guard !closing, ready, !importing, !pending.isEmpty else { return }
        importing = true
        let url = pending.removeFirst()
        let kind = imageTypes.contains(url.pathExtension.lowercased()) ? "image" : "script"
        web.callAsyncJavaScript("await window.boardPicked(path,kind); return true;",arguments:["path":url.path,"kind":kind],in:nil,in:.page) { [weak self] result in
            guard let self = self else { return }
            self.importing = false
            if case .failure(let error) = result { self.inform("文件导入中断。"+error.localizedDescription) }
            self.nextInput()
            if self.pending.isEmpty && !self.importing { self.didFinishOpening?() }
        }
    }

    private func openWebLink(_ url: URL) {
        guard ["http","https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host, !host.isEmpty, !local(url),
              url.user == nil, url.password == nil else { return }
        NSWorkspace.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        guard let url = action.request.url, local(url) else {
            if action.navigationType == .linkActivated, let url = action.request.url { openWebLink(url) }
            decisionHandler(.cancel); return
        }
        decisionHandler(url.path.hasPrefix("/download/") && action.shouldPerformDownload ? .download : .allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy)->Void) {
        guard let url = response.response.url, local(url) else { decisionHandler(.cancel); return }
        decisionHandler(url.path.hasPrefix("/download/") ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?)->Void) {
        guard local(response.url), response.url?.path.hasPrefix("/download/") == true else { completionHandler(nil); return }
        let panel = NSSavePanel()
        panel.delegate = self
        panel.title = "另存分镜导出文件"
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.canCreateDirectories = true
        panel.beginSheetModal(for:window) { [weak self] answer in
            guard let self = self, answer == .OK, let target = panel.url, physicalLocation(target,newLeaf:true) else { completionHandler(nil); return }
            let stage = target.deletingLastPathComponent().appendingPathComponent(".jingxu-" + UUID().uuidString + ".download")
            self.destinations[ObjectIdentifier(download)] = SaveDestination(stage:stage,target:target,overwrite:FileManager.default.fileExists(atPath:target.path))
            completionHandler(stage)
        }
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy)->Void) {
        decisionHandler(local(request.url) ? .allow : .cancel)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let d = destinations.removeValue(forKey:ObjectIdentifier(download)) else { return }
        do {
            guard physicalLocation(d.target,newLeaf:true) else { throw CocoaError(.fileWriteNoPermission) }
            if d.overwrite && FileManager.default.fileExists(atPath:d.target.path) {
                _ = try FileManager.default.replaceItemAt(d.target,withItemAt:d.stage)
            } else { try FileManager.default.moveItem(at:d.stage,to:d.target) }
            inform("已另存为「" + d.target.lastPathComponent + "」。")
        } catch {
            try? FileManager.default.removeItem(at:d.stage)
            inform("未能另存文件。"+error.localizedDescription)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let d = destinations.removeValue(forKey:ObjectIdentifier(download)) { try? FileManager.default.removeItem(at:d.stage) }
        if (error as NSError).code != NSURLErrorCancelled { inform("下载未完成。"+error.localizedDescription) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        if let url = launchURL { webView.load(URLRequest(url:url)) }
    }

    func prepareToLeave(_ done: @escaping (Bool) -> Void) {
        guard !panelOpening, destinations.isEmpty, !importing, pending.isEmpty else {
            inform("请先完成文件操作，再离开分镜。")
            done(false)
            return
        }
        guard ready, !closing else { done(true); return }
        var completed = false
        func resolve(_ outcome: String) {
            guard !completed else { return }
            completed = true
            if outcome == "saved" { done(true); return }
            if outcome == "busy" {
                inform("分镜正在处理文件，请在操作完成后切换。")
                done(false)
                return
            }
            let alert = NSAlert()
            alert.messageText = outcome == "draft" ? "剧本或工程名称尚未提交" : "修改尚未保存"
            alert.informativeText = "可以返回分镜继续编辑，也可以放弃尚未保存的内容。"
            alert.addButton(withTitle:"返回分镜")
            alert.addButton(withTitle:"放弃并离开")
            alert.beginSheetModal(for:window) { done($0 == .alertSecondButtonReturn) }
        }
        web.callAsyncJavaScript("return await window.jingxuPrepareToLeave();", arguments:[:], in:nil, in:.page) { result in
            switch result {
            case .success(let value): resolve(value as? String ?? "failed")
            case .failure: resolve("failed")
            }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+20) { resolve("failed") }
    }

    func stop() {
        guard !closing else { return }
        closing = true
        ready = false
        web.navigationDelegate = nil
        web.configuration.userContentController.removeAllScriptMessageHandlers()
        web.configuration.userContentController.removeAllUserScripts()
        web.stopLoading()
        web.removeFromSuperview()
        web = nil
        status = nil
        launchURL = nil
        if server?.isRunning == true { server?.terminate() }
        server = nil
        for d in destinations.values { try? FileManager.default.removeItem(at:d.stage) }
        destinations.removeAll()
        try? log?.close()
        log = nil
    }
}
