import AppKit
import WebKit

/// Atelier keeps its project data locally. Folder grants require two native decisions.
final class AtelierModule: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let view = NSView()
    private weak var window: NSWindow?
    private let folders = StudioCanvasFolders()
    private let server = Process()
    private let web: WKWebView
    private let status = NSTextField(wrappingLabelWithString: "正在打开 Atelier…")
    private var origin: URL?
    private var ready = false
    private var stopped = false
    private var isFlushing = false
    private var userGesture: TimeInterval = -.infinity
    private var inputMonitor: Any?
    private var active = [ObjectIdentifier: WKDownload]()
    private struct Destination {
        let temporary: URL
        let final: URL
        let overwrite: Bool
    }
    private var destinations = [ObjectIdentifier: Destination]()

    init(window: NSWindow, resources: URL) {
        self.window = window
        let config = WKWebViewConfiguration()
        StudioLocale.install(config, resources: resources)
        config.websiteDataStore = .nonPersistent()
        config.preferences.isElementFullscreenEnabled = true
        config.mediaTypesRequiringUserActionForPlayback = []
        // WebKit may not have acquired the blob yet when an export calls revoke
        // in the same turn as anchor.click(). Delay only those download URLs.
        let script = """
        (() => {
          if (location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
          const held = new Set();
          const revoke = URL.revokeObjectURL.bind(URL);
          const click = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function() {
            if (this.hasAttribute('download') && this.href.startsWith('blob:' + location.origin + '/')) {
              const href = this.href;
              held.add(href);
              setTimeout(() => held.delete(href), 15000);
            }
            return click.call(this);
          };
          URL.revokeObjectURL = value => {
            if (held.has(value)) { setTimeout(() => revoke(value), 15000); return; }
            revoke(value);
          };
        })()
        """
        config.userContentController.addUserScript(WKUserScript(source: script,
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.uiDelegate = self
        web.navigationDelegate = self
        web.underPageBackgroundColor = NSColor(srgbRed: 0.047, green: 0.052, blue: 0.10, alpha: 1)
        web.translatesAutoresizingMaskIntoConstraints = false
        status.translatesAutoresizingMaskIntoConstraints = false
        status.alignment = .center
        status.textColor = .secondaryLabelColor
        view.addSubview(web)
        view.addSubview(status)
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.topAnchor.constraint(equalTo: view.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            status.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.8)
        ])
        inputMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseUp, .otherMouseUp, .keyDown]) { [weak self] event in
            guard let self, event.window === self.window, let host = self.window else { return event }
            if event.type == .keyDown {
                if [36, 49, 76].contains(event.keyCode),
                   let view = host.firstResponder as? NSView, view === self.web || view.isDescendant(of: self.web) {
                    self.userGesture = ProcessInfo.processInfo.systemUptime
                }
            } else if self.web.bounds.contains(self.web.convert(event.locationInWindow, from: nil)) {
                self.userGesture = ProcessInfo.processInfo.systemUptime
            }
            return event
        }
        do { try start(resources) }
        catch { fail("Atelier 无法启动。" + error.localizedDescription) }
    }

    private func start(_ resources: URL) throws {
        let data = Runtime.data("Atelier")
        try FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let pipe = Pipe()
        server.currentDirectoryURL = data
        server.executableURL = Runtime.python
        server.arguments = [resources.appendingPathComponent("server.py").path, "--data", data.path,
                            "--parent", String(ProcessInfo.processInfo.processIdentifier)]
        server.environment = Runtime.environment()
        server.environment?["STUDIO_CANVAS_FOLDER"] = folders.makeKey()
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
                self.fail("Atelier 本地服务已停止。可切换到其他模块后重新打开。")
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
                    self.fail("Atelier 未返回可用的本机地址。")
                    return
                }
                self.origin = url
                self.folders.attach(self.web, origin: url) { [weak self] in
                    guard let self else { return false }
                    return self.ready && !self.stopped && !self.isFlushing && self.server.isRunning
                }
                self.web.load(URLRequest(url: url))
            }
        }
    }

    private func fail(_ message: String) {
        ready = false
        status.stringValue = message
        status.isHidden = false
        web.isHidden = true
    }

    private func local(_ url: URL?) -> Bool {
        guard let url, let origin, !stopped, server.isRunning else { return false }
        return url.scheme == "http" && url.host == "127.0.0.1" && url.port == origin.port
            && url.user == nil && url.password == nil
    }

    private func localDownload(_ url: URL?) -> Bool {
        if local(url) { return true }
        guard let url, let port = origin?.port, local(web.url) else { return false }
        return url.absoluteString.hasPrefix("blob:http://127.0.0.1:\(port)/")
    }

    private func trusted(_ frame: WKFrameInfo) -> Bool {
        let src = frame.securityOrigin
        return frame.isMainFrame && frame.webView === web && local(web.url) && src.protocol == "http"
            && src.host == "127.0.0.1" && src.port == origin?.port
    }

    func webView(_ page: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !stopped, let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload && trusted(action.sourceFrame) && localDownload(url) {
            decisionHandler(.download)
            return
        }
        if local(url) { decisionHandler(.allow); return }
        if action.navigationType == .linkActivated, trusted(action.sourceFrame),
           ProcessInfo.processInfo.systemUptime - userGesture < 1.5,
           url.scheme == "https", url.user == nil, url.password == nil,
           let host = url.host, !host.isEmpty, action.targetFrame?.isMainFrame != false {
            userGesture = -.infinity
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ page: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard localDownload(response.response.url) else { decisionHandler(.cancel); return }
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
        let isFile = disposition?.lowercased().hasPrefix("attachment") == true || !response.canShowMIMEType
        decisionHandler(isFile ? .download : .allow)
    }

    func webView(_ page: WKWebView, didFinish navigation: WKNavigation!) {
        guard local(page.url) else { return }
        ready = true
        status.isHidden = true
        page.isHidden = false
        window?.makeFirstResponder(page)
    }

    func webView(_ page: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
        guard !stopped, !ready, (error as NSError).code != NSURLErrorCancelled else { return }
        fail("Atelier 页面无法载入。" + error.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ page: WKWebView) {
        if !stopped { fail("Atelier 页面已停止响应。切换模块后可重新打开已保存的项目。") }
    }

    func webView(_ page: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard trusted(frame), let window, window.attachedSheet == nil, !isFlushing else {
            completionHandler(nil)
            return
        }
        let picker = NSOpenPanel()
        picker.title = "为 Atelier 选择文件"
        picker.prompt = "打开"
        picker.canChooseFiles = true
        picker.canChooseDirectories = false
        picker.canCreateDirectories = false
        picker.resolvesAliases = false
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let self, self.trusted(frame), !picker.urls.isEmpty,
                  picker.urls.allSatisfy({ url in
                      guard url.isFileURL, !url.pathComponents.contains(where: { $0.contains("别动") || $0.contains("別動") }),
                            url.standardizedFileURL.path == url.resolvingSymlinksInPath().standardizedFileURL.path,
                            let flags = try? url.resourceValues(forKeys: [.isRegularFileKey, .isAliasFileKey]) else { return false }
                      return flags.isRegularFile == true && flags.isAliasFile != true
                  }) else { completionHandler(nil); return }
            completionHandler(picker.urls)
        }
    }

    private func dialog(_ text: String, frame: WKFrameInfo, cancel: Bool, field: NSTextField? = nil,
                        response: @escaping (Bool) -> Void) {
        guard trusted(frame), let window, window.attachedSheet == nil else { response(false); return }
        let alert = NSAlert()
        alert.messageText = "Atelier"
        alert.informativeText = text
        alert.addButton(withTitle: "确定")
        if cancel { alert.addButton(withTitle: "取消") }
        if let field { alert.accessoryView = field; alert.window.initialFirstResponder = field }
        alert.beginSheetModal(for: window) { choice in response(choice == .alertFirstButtonReturn) }
    }

    func webView(_ page: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        dialog(message, frame: frame, cancel: false) { _ in completionHandler() }
    }

    func webView(_ page: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        dialog(message, frame: frame, cancel: true, response: completionHandler)
    }

    func webView(_ page: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 390, height: 24))
        field.stringValue = defaultText ?? ""
        dialog(prompt, frame: frame, cancel: true, field: field) { ok in completionHandler(ok ? field.stringValue : nil) }
    }

    func webView(_ page: WKWebView, navigationAction action: WKNavigationAction, didBecome download: WKDownload) {
        track(download)
    }

    func webView(_ page: WKWebView, navigationResponse response: WKNavigationResponse, didBecome download: WKDownload) {
        track(download)
    }

    private func track(_ download: WKDownload) {
        active[ObjectIdentifier(download)] = download
        download.delegate = self
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(local(request.url) ? .allow : .cancel)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let id = ObjectIdentifier(download)
        guard !stopped, active[id] != nil, localDownload(response.url), local(web.url),
              let window, window.attachedSheet == nil else {
            active.removeValue(forKey: id)
            completionHandler(nil)
            return
        }
        let panel = NSSavePanel()
        panel.title = "导出 Atelier 文件"
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] reply in
            guard reply == .OK, let target = panel.url, target.isFileURL, let self, !self.stopped else {
                self?.active.removeValue(forKey: id)
                completionHandler(nil)
                return
            }
            let temp = target.deletingLastPathComponent().appendingPathComponent(".atelier-" + UUID().uuidString)
            self.destinations[id] = Destination(temporary: temp, final: target,
                                                overwrite: FileManager.default.fileExists(atPath: target.path))
            completionHandler(temp)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        let id = ObjectIdentifier(download)
        active.removeValue(forKey: id)
        guard let d = destinations.removeValue(forKey: id) else { return }
        let fm = FileManager.default
        do {
            if d.overwrite && fm.fileExists(atPath: d.final.path) {
                _ = try fm.replaceItemAt(d.final, withItemAt: d.temporary)
            } else { try fm.moveItem(at: d.temporary, to: d.final) }
        } catch {
            try? fm.removeItem(at: d.temporary)
            downloadError(error)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let id = ObjectIdentifier(download)
        active.removeValue(forKey: id)
        if let d = destinations.removeValue(forKey: id) { try? FileManager.default.removeItem(at: d.temporary) }
        if (error as NSError).code != NSURLErrorCancelled { downloadError(error) }
    }

    private func downloadError(_ error: Error) {
        guard !stopped, let window, window.attachedSheet == nil else { return }
        let alert = NSAlert(error: error)
        alert.messageText = "无法完成 Atelier 下载"
        alert.beginSheetModal(for: window)
    }

    func zoom(_ delta: CGFloat) {
        web.pageZoom = delta == 0 ? 1 : min(2, max(0.5, web.pageZoom + delta))
    }

    func prepareToLeave(_ done: @escaping (String?) -> Void) {
        if folders.busy { done("请先完成或取消文件夹授权。"); return }
        if window?.attachedSheet != nil { done("请先关闭 Atelier 当前对话框。"); return }
        if !active.isEmpty { done("正在导出 Atelier 文件，请稍候。"); return }
        guard ready, !stopped, local(web.url) else { done(nil); return }
        isFlushing = true
        let script = """
        if (typeof window.workbenchFlush !== 'function') return true;
        document.activeElement?.blur();
        const root = document.documentElement;
        const previous = root.inert;
        root.inert = true;
        let timer;
        try {
          const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('保存仍未完成，请稍后再试。')), 45000);
          });
          const result = await Promise.race([window.workbenchFlush(), timeout]);
          if (result === true) return true;
          root.inert = previous;
          return String(result?.error || result?.message || (typeof result === 'string' && result) || 'Atelier 工程保存未完成。');
        } catch (e) {
          root.inert = previous;
          return String(e?.message || e || 'Atelier 工程保存失败。');
        } finally { clearTimeout(timer); }
        """
        web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
            self?.isFlushing = false
            switch result {
            case .success(let reply):
                if reply as? Bool == true { done(nil) }
                else { done((reply as? String) ?? "Atelier 工程未确认保存。") }
            case .failure(let error): done("Atelier 工程未能保存。" + error.localizedDescription)
            }
        }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        folders.detach()
        if let inputMonitor { NSEvent.removeMonitor(inputMonitor); self.inputMonitor = nil }
        web.stopLoading()
        web.pauseAllMediaPlayback()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        for task in active.values { task.cancel { _ in } }
        for d in destinations.values { try? FileManager.default.removeItem(at: d.temporary) }
        active.removeAll()
        destinations.removeAll()
        server.terminationHandler = nil
        if server.isRunning { server.terminate() }
    }
}
