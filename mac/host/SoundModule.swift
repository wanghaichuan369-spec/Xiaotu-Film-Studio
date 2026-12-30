import AppKit
import WebKit

private final class StemNoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class SoundModule: NSObject, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, NSDraggingSource {
    private let draftFile: URL
    private weak var window: NSWindow?
    private let resources: URL
    private let stateDirectory: URL?
    private let web: WKWebView
    var view: NSView { web }
    private let status = NSTextField(labelWithString: "正在打开本地声音索引…")
    private var worker: Process?
    private var endpoint: URL?
    private var monitor: Any?
    private var lastDragEvent: NSEvent?
    private var dragGesture = 0
    private var dragLookup: URLSessionDataTask?
    private var stopped = false
    private var pageLoaded = false
    private let stemKey = (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    private var stemPanel: NSOpenPanel?
    private var stemSession: URLSession?

    init(window: NSWindow, resources: URL, stateDirectory: URL? = nil) {
        self.window = window
        self.resources = resources
        let soundState = stateDirectory ?? Runtime.data("Sound")
        self.stateDirectory = soundState
        draftFile = soundState.appendingPathComponent("workspace-revision-drafts.json")
        let config = WKWebViewConfiguration()
        Runtime.addAmbient(to: config, resources: resources)
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        if let data = try? Data(contentsOf: draftFile),
           (try? JSONSerialization.jsonObject(with: data)) is [[Any]],
           let drafts = String(data: data, encoding: .utf8) {
            let restoreScript = "window.soundRevisionDrafts = \(drafts);"
            config.userContentController.addUserScript(WKUserScript(source: restoreScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let dragScript = """
        document.addEventListener('dragstart', function(event) {
          const node = event.target.closest('[data-native-drag][data-asset-id]');
          if (node && /^[0-9]+$/.test(node.dataset.assetId)) {
            event.preventDefault();
            window.webkit.messageHandlers.mediaDrag.postMessage(node.dataset.assetId);
          }
        });
        """
        config.userContentController.addUserScript(WKUserScript(source: dragScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        config.userContentController.add(self, name: "mediaDrag")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "stemFolder")
        config.userContentController.add(self, name: "openLibrary")
        web.navigationDelegate = self
        web.appearance = NSAppearance(named: .darkAqua)
        web.underPageBackgroundColor = NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.10, alpha: 1)
        status.textColor = .secondaryLabelColor
        status.translatesAutoresizingMaskIntoConstraints = false
        web.addSubview(status)
        NSLayoutConstraint.activate([status.centerXAnchor.constraint(equalTo: web.centerXAnchor), status.centerYAnchor.constraint(equalTo: web.centerYAnchor)])
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp]) { [weak self] event in
            guard let self else { return event }
            if event.type == .leftMouseDragged {
                self.lastDragEvent = event
            } else {
                self.dragGesture += 1
                self.lastDragEvent = nil
                self.dragLookup?.cancel()
            }
            return event
        }
        startServer()
    }

    private func startServer() {
        let process = Process()
        worker = process
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.executableURL = Runtime.python
        var soundEnvironment = Runtime.environment()
        var arguments = ["-B", "-u", resources.appendingPathComponent("backend.py").path, "--parent-pid", String(ProcessInfo.processInfo.processIdentifier)]
        if let stateDirectory { arguments += ["--state", stateDirectory.path] }
        soundEnvironment["STUDIO_STEM_GRANT"] = stemKey
        process.environment = soundEnvironment
        process.arguments = arguments
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, !self.stopped else { return }
                self.status.stringValue = "声音索引服务已停止。请切换模块后重新打开音效。"
                self.status.isHidden = false
            }
        }
        do { try process.run() } catch {
            status.stringValue = "无法启动声音索引。\(error.localizedDescription)"
            return
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let line = String(data: output.fileHandleForReading.availableData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async {
                guard let self, !self.stopped, let line, let url = URL(string: line),
                      url.scheme == "http", url.host == "127.0.0.1", url.port != nil else { return }
                self.endpoint = url
                self.web.load(URLRequest(url: url))
            }
        }
    }

    func prepareToLeave(_ completion: @escaping (String?) -> Void) {
        if stemPanel != nil || stemSession != nil { completion("请先完成分轨导出位置选择。"); return }
        guard pageLoaded, !stopped else { completion(nil); return }
        let script = """
        if (typeof prepareSoundToLeave !== 'function') return null;
        const problem = await prepareSoundToLeave();
        return problem || {drafts: Array.from(revisionDrafts.entries())};
        """
        web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                if let dictionary = value as? [String: Any], let drafts = dictionary["drafts"] as? [[Any]] {
                    do {
                        if drafts.isEmpty {
                            if FileManager.default.fileExists(atPath: self.draftFile.path) { try FileManager.default.removeItem(at: self.draftFile) }
                        } else {
                            let data = try JSONSerialization.data(withJSONObject: drafts)
                            try data.write(to: self.draftFile, options: .atomic)
                        }
                    } catch {
                        completion("音效修订草稿未能保存。\(error.localizedDescription)")
                        return
                    }
                }
                completion(value as? String)
            case .failure(_): completion(nil)
            }
        }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        dragLookup?.cancel()
        if let monitor { NSEvent.removeMonitor(monitor); self.monitor = nil }
        stemPanel?.cancel(nil)
        stemSession?.invalidateAndCancel()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "stemFolder", contentWorld: .page)
        web.configuration.userContentController.removeScriptMessageHandler(forName: "mediaDrag")
        web.configuration.userContentController.removeScriptMessageHandler(forName: "openLibrary")
        web.navigationDelegate = nil
        web.stopLoading()
        web.pauseAllMediaPlayback()
        if let worker, worker.isRunning { worker.terminate() }
        worker = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        status.isHidden = true
        if webView.window != nil { window?.makeFirstResponder(webView) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let endpoint, url.scheme == endpoint.scheme, url.host == endpoint.host, url.port == endpoint.port else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }

    private func isLibraryMessage(_ message: WKScriptMessage) -> Bool {
        guard !stopped, let endpoint, message.webView === web, message.frameInfo.isMainFrame else { return false }
        let origin = message.frameInfo.securityOrigin
        return origin.protocol == endpoint.scheme && origin.host == endpoint.host && origin.port == endpoint.port
    }

    private func validStemPage(_ message: WKScriptMessage) -> Bool {
        guard pageLoaded, worker?.isRunning == true, isLibraryMessage(message),
              let endpoint, let port = endpoint.port, let page = web.url,
              let source = message.frameInfo.request.url else { return false }
        for url: URL in [endpoint, page, source] {
            guard url.scheme == "http", url.host == "127.0.0.1", url.port == port,
                  url.user == nil, url.password == nil else { return false }
        }
        return ["", "/", "/index.html"].contains(page.path)
    }

    private func chooseStemFolder(_ message: WKScriptMessage, reply: @escaping (Any?, String?) -> Void) {
        guard message.body is NSNull, validStemPage(message), let window, let endpoint,
              let target = URL(string: "/api/stems/grant", relativeTo: endpoint)?.absoluteURL else {
            reply(["error":"只能从本机音效页面选择分轨导出位置。"], nil)
            return
        }
        guard window.attachedSheet == nil, stemPanel == nil, stemSession == nil else {
            reply(NSNull(), nil)
            return
        }
        let panel = NSOpenPanel()
        panel.title = "选择分轨导出位置"
        panel.message = "请核对导出文件夹。允许后，本次分轨结果将保存到所选位置。"
        panel.prompt = "允许导出到此处"
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = false
        stemPanel = panel
        panel.beginSheetModal(for: window) { [weak self] result in
            self?.stemPanel = nil
            guard result == .OK, let self, let folder = panel.url, folder.isFileURL, self.validStemPage(message) else {
                reply(NSNull(), nil)
                return
            }
            let path = folder.standardizedFileURL.path
            guard !folder.pathComponents.contains(where: { $0.contains("别动") || $0.contains("別動") }) else {
                reply(["error":"已跳过受保护目录，请选择其他位置。"], nil)
                return
            }
            var request = URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
            request.httpMethod = "POST"
            request.httpShouldHandleCookies = false
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(self.stemKey, forHTTPHeaderField: "X-Studio-Stems")
            request.httpBody = try? JSONSerialization.data(withJSONObject: ["path": path])
            let config = URLSessionConfiguration.ephemeral
            config.connectionProxyDictionary = [:]
            config.httpShouldSetCookies = false
            let session = URLSession(configuration: config, delegate: StemNoRedirect(), delegateQueue: .main)
            self.stemSession = session
            session.dataTask(with: request) { [weak self] data, response, _ in
                defer {
                    self?.stemSession?.finishTasksAndInvalidate()
                    self?.stemSession = nil
                }
                guard let self, self.validStemPage(message), let response = response as? HTTPURLResponse,
                      response.url == target, let data,
                      let json = try? JSONSerialization.jsonObject(with: data) as? [String:Any] else {
                    reply(["error":"分轨服务未能确认导出位置，请重试。"], nil)
                    return
                }
                if (200..<300).contains(response.statusCode), let ticket = json["ticket"] as? String, !ticket.isEmpty,
                   let accepted = json["path"] as? String, !accepted.isEmpty {
                    reply(["ticket":ticket, "path":accepted], nil)
                } else {
                    reply(["error":(json["error"] as? String) ?? "未获准写入导出文件夹。"], nil)
                }
            }.resume()
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.name == "stemFolder" else { replyHandler(nil, "未知音效操作。"); return }
        chooseStemFolder(message, reply: replyHandler)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if Runtime.handleLibrary(message, in: web, origin: endpoint) { return }
        guard message.name == "mediaDrag", isLibraryMessage(message), let endpoint,
              let value = message.body as? String, let id = Int64(value), id > 0, String(id) == value,
              let event = lastDragEvent, event.window === window, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        let gesture = dragGesture
        guard let lookup = URL(string: "/api/items/" + value, relativeTo: endpoint)?.absoluteURL,
              let key = URLComponents(url: endpoint, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "key" })?.value else { return }
        var request = URLRequest(url: lookup, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
        request.httpShouldHandleCookies = false
        request.setValue("studioSound=" + key, forHTTPHeaderField: "Cookie")
        dragLookup?.cancel()
        dragLookup = URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url == lookup,
                  let data, let asset = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  (asset["id"] as? NSNumber)?.int64Value == id, let path = asset["path"] as? String, (path as NSString).isAbsolutePath else { return }
            let url = URL(fileURLWithPath: path).standardizedFileURL
            var isDirectory: ObjCBool = false
            guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue else { return }
            DispatchQueue.main.async {
                guard let self, !self.stopped, self.dragGesture == gesture, NSEvent.pressedMouseButtons & 1 == 1, event.window === self.window else { return }
                let item = NSDraggingItem(pasteboardWriter: url as NSURL)
                let position = self.web.convert(event.locationInWindow, from: nil)
                let icon = NSWorkspace.shared.icon(forFile: url.path)
                item.setDraggingFrame(NSRect(x: position.x - 18, y: position.y - 18, width: 36, height: 36), contents: icon)
                self.web.beginDraggingSession(with: [item], event: event, source: self)
            }
        }
        dragLookup?.resume()
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation { .copy }
}
