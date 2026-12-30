import AppKit
import Foundation
import WebKit

enum Runtime {
    static let resources = Bundle.main.resourceURL!
    static let python = resources.appendingPathComponent("runtime/bin/python3.12")
    static let dataRoot = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("工作台-分享版", isDirectory: true)
    static func data(_ name: String) -> URL { dataRoot.appendingPathComponent(name, isDirectory: true) }
    static func environment() -> [String: String] {
        let common = resources.appendingPathComponent("common")
        let tools = resources.appendingPathComponent("tools")
        var env = ProcessInfo.processInfo.environment.filter {
            !$0.key.hasPrefix("PYTHON") && !$0.key.hasPrefix("STUDIO_") && !$0.key.hasPrefix("DYLD_")
        }
        env["PYTHONNOUSERSITE"] = "1"
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        env["PYTHONUTF8"] = "1"
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONPATH"] = common.path
        env["STUDIO_COMMON"] = common.path
        env["STUDIO_DATA_ROOT"] = dataRoot.path
        env["STUDIO_TOOLS"] = tools.path
        env["STUDIO_FFMPEG"] = tools.appendingPathComponent("ffmpeg").path
        env["STUDIO_FFPROBE"] = tools.appendingPathComponent("ffprobe").path
        env["SSL_CERT_FILE"] = resources.appendingPathComponent("runtime/lib/python3.12/site-packages/certifi/cacert.pem").path
        env["PATH"] = tools.path + ":/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
        return env
    }
    private static func savedAppearance() -> String? {
        let file = data("Library").appendingPathComponent("preferences.json")
        guard let info = try? file.resourceValues(forKeys:[.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
              info.isRegularFile == true, info.isSymbolicLink != true,
              let size = info.fileSize, size > 0, size <= 256 * 1024,
              let bytes = try? Data(contentsOf:file),
              let settings = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any] else { return nil }
        var safe = [String:String]()
        for key in ["accent","background"] {
            guard let value = settings[key] as? String, value.utf8.count == 7, value.first == "#",
                  value.utf8.dropFirst().allSatisfy({ byte in
                      (48...57).contains(byte) || (65...70).contains(byte) || (97...102).contains(byte)
                  }) else { continue }
            safe[key] = value
        }
        if let mode = settings["motion"] as? String, ["on","off","system"].contains(mode) {
            safe["motion"] = mode
        }
        guard !safe.isEmpty, let encoded = try? JSONEncoder().encode(safe) else { return nil }
        return String(data:encoded,encoding:.utf8)
    }

    static func addAmbient(to configuration: WKWebViewConfiguration, resources: URL) {
        StudioLocale.install(configuration, resources: resources)
        let module = resources.lastPathComponent
        guard ["Board", "Study", "Film", "Sound"].contains(module) else { return }
        let sourceURL = resources.deletingLastPathComponent().appendingPathComponent("common/ambient.js")
        guard let source = try? String(contentsOf: sourceURL, encoding: .utf8) else { return }
        let appearance = savedAppearance().map { "window.__studioAppearance = \($0);\n" } ?? ""
        let localScript = """
        if (window === window.top && location.protocol === 'http:' &&
            ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
            \(appearance)
            \(source)
        }
        """
        let script = WKUserScript(source: localScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        configuration.userContentController.addUserScript(script)
    }
    static var openLibrary: (() -> Void)?
    static func handleLibrary(_ message: WKScriptMessage, in web: WKWebView?, origin: URL?) -> Bool {
        guard message.name == "openLibrary" else { return false }
        let src = message.frameInfo.securityOrigin
        if let origin, let web, message.webView === web, message.frameInfo.isMainFrame,
           src.protocol == "http", src.host == "127.0.0.1", src.port == origin.port,
           web.url?.port == origin.port, web.url?.host == origin.host {
            DispatchQueue.main.async { openLibrary?() }
        }
        return true
    }
}

/// Each local canvas service receives a fresh, private grant key. Remote browser
/// workspaces are created separately and never attach this handler.
private final class CanvasFolderNoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class StudioCanvasFolders: NSObject, WKScriptMessageHandlerWithReply {
    private weak var page: WKWebView?
    private var key = ""
    private var endpoint: URL?
    private var isActive: () -> Bool = { false }
    private var picker: NSOpenPanel?
    private var warning: NSAlert?
    private var session: URLSession?
    private var current: WKScriptMessage?
    private var response: ((Any?, String?) -> Void)?
    var busy: Bool { current != nil }

    func makeKey() -> String {
        detach()
        key = (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
        return key
    }

    func attach(_ page: WKWebView, origin: URL, active: @escaping () -> Bool) {
        guard self.page == nil, !key.isEmpty, origin.scheme == "http", origin.host == "127.0.0.1",
              origin.port != nil, origin.path == "/launch", origin.user == nil, origin.password == nil,
              let target = URL(string: "/api/canvas-folders/grant", relativeTo: origin)?.absoluteURL else { return }
        self.page = page
        endpoint = target
        isActive = active
        page.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "studioFolders")
    }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        guard isActive(), let page, let endpoint, page.window != nil, !page.isHidden, !page.isLoading,
              page === message.webView, message.frameInfo.isMainFrame,
              let url = page.url, let source = message.frameInfo.request.url,
              ["", "/", "/index.html"].contains(url.path) else { return false }
        let frame = message.frameInfo.securityOrigin
        guard frame.protocol == "http", frame.host == "127.0.0.1", frame.port == endpoint.port else { return false }
        for address: URL in [url,source] {
            guard address.scheme == "http", address.host == "127.0.0.1", address.port == endpoint.port,
                  address.user == nil, address.password == nil else { return false }
        }
        return true
    }

    private func finish(_ value: Any) {
        let reply = response
        current = nil
        response = nil
        reply?(value, nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.name == "studioFolders", message.body is NSNull, trusted(message), let window = page?.window else {
            replyHandler(["error": "请从本地画布或 Atelier 选择素材文件夹。"], nil)
            return
        }
        guard !busy, window.attachedSheet == nil else { replyHandler(NSNull(), nil); return }
        current = message
        response = replyHandler
        let panel = NSOpenPanel()
        panel.title = "选择本地素材文件夹"
        panel.message = "选择后请核对完整路径。确认授权后才会自动检索文件夹。"
        panel.prompt = "选择此文件夹"
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = false
        panel.canCreateDirectories = false
        picker = panel
        panel.beginSheetModal(for: window) { [weak self] choice in
            guard let self, self.current === message else { return }
            self.picker = nil
            guard choice == .OK, self.trusted(message), let url = panel.url, url.isFileURL else {
                self.finish(NSNull()); return
            }
            self.confirm(url.standardizedFileURL.path, for: message, in: window)
        }
    }

    private func confirm(_ path: String, for message: WKScriptMessage, in window: NSWindow) {
        let alert = NSAlert()
        alert.messageText = "允许自动检索此文件夹及子文件夹？"
        alert.informativeText = "原件不会移动或上传，可在本地素材 → 管理授权撤销。"
        let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 460, height: 96))
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.borderType = .bezelBorder
        let text = NSTextView(frame: NSRect(origin: .zero, size: scroll.contentSize))
        text.isEditable = false
        text.isSelectable = true
        text.isHorizontallyResizable = false
        text.isVerticallyResizable = true
        text.minSize = NSSize(width: 0, height: scroll.contentSize.height)
        text.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        text.autoresizingMask = [.width]
        text.textContainer?.widthTracksTextView = true
        text.textContainerInset = NSSize(width: 6, height: 6)
        text.font = NSFont.monospacedSystemFont(ofSize: 13, weight: .regular)
        text.string = path
        text.setAccessibilityLabel("将要检索的文件夹完整路径")
        scroll.documentView = text
        alert.accessoryView = scroll
        let cancel = alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "允许自动检索").keyEquivalent = ""
        cancel.keyEquivalent = "\r"
        alert.window.defaultButtonCell = cancel.cell as? NSButtonCell
        warning = alert
        alert.beginSheetModal(for: window) { [weak self] choice in
            guard let self, self.current === message else { return }
            self.warning = nil
            guard choice == .alertSecondButtonReturn, self.trusted(message), let endpoint = self.endpoint else {
                self.finish(NSNull()); return
            }
            self.grant(path, at: endpoint, for: message)
        }
    }

    private func grant(_ path: String, at target: URL, for message: WKScriptMessage) {
        var request = URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key, forHTTPHeaderField: "X-Studio-Folders")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["path": path])
        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [:]
        config.httpShouldSetCookies = false
        let client = URLSession(configuration: config, delegate: CanvasFolderNoRedirect(), delegateQueue: .main)
        session = client
        client.dataTask(with: request) { [weak self] data, response, _ in
            guard let self, self.current === message else { return }
            self.session?.finishTasksAndInvalidate()
            self.session = nil
            guard self.trusted(message), let http = response as? HTTPURLResponse, http.url == target, let data,
                  let payload = try? JSONSerialization.jsonObject(with: data) as? [String:Any] else {
                self.finish(["error": "工作台未能确认文件夹授权，请检查本机服务。"]); return
            }
            if (200...299).contains(http.statusCode), let id = payload["id"] as? String, !id.isEmpty {
                self.finish(["id": id])
            } else {
                self.finish(["error": (payload["error"] as? String) ?? "未能添加此文件夹。"])
            }
        }.resume()
    }

    func detach() {
        isActive = { false }
        key = ""
        endpoint = nil
        page?.configuration.userContentController.removeScriptMessageHandler(forName: "studioFolders", contentWorld: .page)
        page = nil
        if busy { finish(NSNull()) }
        picker?.cancel(nil)
        picker = nil
        if let sheet = warning?.window, let parent = sheet.sheetParent { parent.endSheet(sheet, returnCode: .alertFirstButtonReturn) }
        warning = nil
        session?.invalidateAndCancel()
        session = nil
    }
}

/// Shared by the personal and portable hosts. The application language never
/// changes the system locale or the content of an external browser.
enum StudioLocale {
    private static let interactiveIndex = Bundle.main.resourceURL?.appendingPathComponent("Interactive/ui/index.html").standardizedFileURL
    private static let preference = "studioInterfaceLanguage"
    static var language: String { UserDefaults.standard.string(forKey: preference) == "en" ? "en" : "zh" }
    static var english: Bool { language == "en" }
    static func text(_ zh: String, _ en: String) -> String { english ? en : zh }
    static let changed = Notification.Name("StudioInterfaceLanguageChanged")

    static func set(_ code: String, in container: NSView) {
        guard ["zh","en"].contains(code), language != code else { return }
        UserDefaults.standard.set(code, forKey: preference)
        NotificationCenter.default.post(name: changed, object: nil)
        updateWeb(in: container)
    }

    static func updateWeb(in view: NSView) {
        if let page = view as? WKWebView {
            let file = page.url?.isFileURL == true && page.url?.standardizedFileURL.path == interactiveIndex?.path
            guard file || (page.url?.scheme == "http" && page.url?.host == "127.0.0.1") else { return }
            let script = """
            if (window === window.top && ((location.protocol === 'http:' && location.hostname === '127.0.0.1') || (location.protocol === 'file:' && location.pathname === filePath))) {
                window.__studioLang = code;
                try { sessionStorage.setItem('studioInterfaceLanguage', code); } catch {}
                window.dispatchEvent(new CustomEvent('studio-language', {detail:code}));
            }
            return true;
            """
            page.callAsyncJavaScript(script, arguments: ["code":language,"filePath":file ? page.url!.path(percentEncoded:true) : ""], in: nil, in: .page) { _ in }
            return
        }
        for child in view.subviews { updateWeb(in: child) }
    }

    static func install(_ configuration: WKWebViewConfiguration, resources: URL) {
        guard ["Sound","Study","Board","Film","Library","Atelier","Canvas","Interactive"].contains(resources.lastPathComponent) else { return }
        let common = resources.deletingLastPathComponent().appendingPathComponent("common")
        guard let words = try? Data(contentsOf: common.appendingPathComponent("locale-en.json")),
              let map = try? JSONDecoder().decode([String:String].self, from: words),
              let data = try? JSONSerialization.data(withJSONObject: map),
              let json = String(data: data,encoding: .utf8),
              let script = try? String(contentsOf: common.appendingPathComponent("locale.js"), encoding:.utf8) else { return }
        let local: String
        if resources.lastPathComponent == "Interactive" {
            let index = resources.appendingPathComponent("ui/index.html").standardizedFileURL
            guard index.path == interactiveIndex?.path,
                  let data = try? JSONEncoder().encode(index.path(percentEncoded:true)),
                  let path = String(data:data,encoding:.utf8) else { return }
            local = "window === window.top && location.protocol === 'file:' && location.pathname === " + path
        } else {
            local = "window === window.top && location.protocol === 'http:' && location.hostname === '127.0.0.1'"
        }
        let settings = """
        if (\(local)) {
            window.__studioStrings = \(json);
            window.__studioLang = '\(language)';
            try {
                const stored = sessionStorage.getItem('studioInterfaceLanguage');
                if (stored === 'en' || stored === 'zh') window.__studioLang = stored;
            } catch {}
        }
        """
        let controller = configuration.userContentController
        controller.addUserScript(WKUserScript(source:settings, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        controller.addUserScript(WKUserScript(source:"if (" + local + ") {\n" + script + "\n}",
                                             injectionTime:.atDocumentEnd,forMainFrameOnly:true))
    }
}
