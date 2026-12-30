import AppKit
import WebKit
import UniformTypeIdentifiers

/// The 1.3 interactive-film editor, hosted as a document workspace.
final class InteractiveModule: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private unowned let window: NSWindow
    private let web: WKWebView
    var view: NSView { web }
    private let document: URL
    private var ready = false
    private var stopped = false
    private var quitting = false
    private var exportBusy = false
    private var currentDownload: WKDownload?
    private var transfer: Transfer?
    private var closingTicket: UUID?

    init(window: NSWindow, resources: URL) {
        self.window = window
        document = resources.appendingPathComponent("ui/index.html").standardizedFileURL
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.preferences.isElementFullscreenEnabled = true
        config.mediaTypesRequiringUserActionForPlayback = []
        StudioLocale.install(config, resources: resources)
        let bridge = resources.appendingPathComponent("ui/ExportRecovery.js")
        let source = try? String(contentsOf: bridge, encoding: .utf8)
        if let source {
            config.userContentController.addUserScript(WKUserScript(
                source:source, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        }
        web = WKWebView(frame:.zero, configuration:config)
        super.init()
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false
        web.uiDelegate = self
        web.navigationDelegate = self
        guard source != nil, FileManager.default.isReadableFile(atPath: document.path) else {
            notice("互动影游没有载入", "文件不完整，请重新安装完整的应用包。")
            return
        }
        web.loadFileURL(document, allowingReadAccessTo:document)
    }

    static func populate(_ menu: NSMenu, target: AnyObject, action: Selector) {
        func command(_ zh: String, _ en: String, _ id: String, _ key: String = "") {
            let item = menu.addItem(withTitle: StudioLocale.text(zh,en), action: action, keyEquivalent:key)
            item.target = target
            item.representedObject = id
        }
        command("新建项目…","New Project…","new","n")
        command("本地项目…","Local Projects…","projects")
        command("导入项目 JSON…","Import Project JSON…","import","I")
        command("保存项目","Save Project","save","s")
        command("另存副本…","Save a Copy…","copyProject","S")
        command("备份与恢复…","Backup and Restore…","backups")
        command("导出项目或离线播放包…","Export Project or Offline Player…","export","e")
        command("重新保存上次导出…","Recover Last Export…","recover")
        menu.addItem(.separator())
        command("潮刃守夜 · 新建动作战斗","Create a Tideblade Battle","duel")
        command("新建视频战斗示例","New Video Battle Example","battle")
        command("新建归航信号演示","New Homecoming Demo","showcase")
        command("新建双生鸢示例","New Twin Kites Example","twinDemo")
        menu.addItem(.separator())
        command("设定库","World Settings","library")
        command("素材库","Media Library","media")
        command("适应画布","Fit Canvas","fit","0")
        command("检查项目","Check Project","check","k")
        command("走查覆盖","Check Coverage","coverage")
        command("从头严格预览","Preview from Start","play","p")
        command("从当前节点预览","Preview from Current Node","playHere","P")
        menu.addItem(.separator())
        command("新手引导","Getting Started","guide")
        command("观看演示","Watch Demo","lesson")
        command("使用帮助","Help","help","?")
    }

    private func notice(_ title: String, _ text: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: "知道了")
        alert.runModal()
    }

    func perform(_ id: String) {
        guard !stopped, ready, !quitting, !exportBusy, window.attachedSheet == nil else { return }
        if id == "recover" {
            beginRecovery(nil, expectedID: nil)
            return
        }
        // Only fixed command identifiers from this menu ever reach this function.
        let script = """
        if (document.querySelector('#modal')?.open || !document.querySelector('#screen')?.hidden) return false;
        if (command === 'save') return await globalThis.yingzhiHostFlush(true);
        let button = document.querySelector('#app [data-do="'+command+'"]');
        if (!button && command !== 'guide' && command !== 'lesson') {
            document.querySelector('#projectSwitch')?.click();
            button = document.querySelector('#floating [data-do="'+command+'"]');
        }
        if (!button || button.disabled) return false;
        button.click(); return true;
        """
        web.callAsyncJavaScript(script, arguments: ["command":id], in: nil, in: .page) { result in
            if (try? result.get() as? Bool) != true { NSSound.beep() }
        }
    }

    func prepareToLeave(_ done: @escaping (String?) -> Void) {
        guard !exportBusy, window.attachedSheet == nil else {
            done(StudioLocale.text("请先完成当前文件操作。","Finish the current file operation first.")); return
        }
        guard ready, !stopped else { done(nil); return }
        guard !quitting else {
            done(StudioLocale.text("正在保存互动影游。","Saving the interactive project.")); return
        }
        quitting = true
        let ticket = UUID()
        closingTicket = ticket
        func finish(_ state: String) {
            guard closingTicket == ticket else { return }
            closingTicket = nil
            if state == "saved" { done(nil); return }
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = state == "draft"
                ? StudioLocale.text("仍有编辑面板打开","An editor is still open")
                : StudioLocale.text("尚未确认本地保存完成","Local save was not confirmed")
            alert.informativeText = state == "draft"
                ? StudioLocale.text("未应用的草稿不会保留。请先应用修改，或确认放弃草稿。","Apply your changes first, or discard the pending draft.")
                : StudioLocale.text("离开可能丢失更改。请先检查保存状态，或导出项目 JSON。","Changes may be lost. Check the project or export a JSON copy before leaving.")
            alert.addButton(withTitle:StudioLocale.text("继续编辑","Keep Editing"))
            alert.addButton(withTitle:StudioLocale.text("仍然离开","Leave Anyway"))
            alert.beginSheetModal(for: window) { [weak self] result in
                let allow = result == .alertSecondButtonReturn
                self?.quitting = allow
                done(allow ? nil : StudioLocale.text("已留在互动影游。","Stayed in Interactive."))
            }
        }
        let check = """
        const saved = await globalThis.yingzhiHostFlush(false);
        if (!saved) return 'unsaved';
        return document.querySelector('#modal')?.open ? 'draft' : 'saved';
        """
        web.callAsyncJavaScript(check, arguments:[:], in:nil, in:.page) { result in
            finish((try? result.get() as? String) ?? "unsaved")
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+15) { finish("unsaved") }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        ready = false
        closingTicket = nil
        web.stopLoading()
        web.pauseAllMediaPlayback()
        web.uiDelegate = nil
        web.navigationDelegate = nil
        currentDownload?.cancel { _ in }
        currentDownload = nil
        transfer?.clean()
        transfer = nil
        web.removeFromSuperview()
    }

    private func isDocument(_ url: URL?) -> Bool {
        guard let url, url.isFileURL, !stopped else { return false }
        return url.standardizedFileURL.path == document.path
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true && isDocument(action.request.url) && !ready {
            decisionHandler(.allow)
        } else if !stopped && ready && action.sourceFrame.isMainFrame && action.shouldPerformDownload
                    && action.request.url?.scheme == "blob" && !exportBusy {
            decisionHandler(.download)
        } else { decisionHandler(.cancel) }
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.isForMainFrame && isDocument(response.response.url) ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = isDocument(webView.url)
        if ready { window.makeFirstResponder(webView) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard !ready, (error as NSError).code != NSURLErrorCancelled else { return }
        notice("工作台没有载入", error.localizedDescription)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if stopped { return }
        ready = false
        let alert = NSAlert()
        alert.messageText = "工作台的内容进程已停止"
        alert.informativeText = "可手动重新载入最近保存的项目。未保存的更改可能已丢失。"
        alert.addButton(withTitle:"重新载入")
        alert.addButton(withTitle:"取消")
        if alert.runModal() == .alertFirstButtonReturn {
            webView.loadFileURL(document, allowingReadAccessTo: document)
        }
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard !stopped, ready, frame.isMainFrame, isDocument(webView.url), !exportBusy,
              !quitting, window.attachedSheet == nil else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.title = "选择本地项目、玩家存档或素材"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.resolvesAliases = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        // Do not filter by registered UTType. Media containers can be valid
        // even if their extension isn't registered on this particular Mac.
        // The workbench validates each chosen file and probes its codec.
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK else { completionHandler(nil); return }
            let files = panel.urls.filter { url in
                url.isFileURL && !url.pathComponents.contains(where: { $0.contains("别动") || $0.contains("別動") }) &&
                url.standardizedFileURL.path == url.resolvingSymlinksInPath().standardizedFileURL.path && ((try? url.resourceValues(forKeys:[.isRegularFileKey]))?.isRegularFile == true)
            }
            completionHandler(files.isEmpty ? nil : files)
        }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        if !stopped && frame.isMainFrame { notice("洗小土互动影游", message) }
        completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard !stopped, frame.isMainFrame else { completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = "请确认操作"
        alert.informativeText = message
        alert.addButton(withTitle:"继续")
        alert.addButton(withTitle:"取消").keyEquivalent = "\u{1b}"
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    // Stage next to the approved path. This permits an atomic same-volume
    // rename even on external disks, with no second full-file read into RAM.
    private struct Transfer {
        private struct Identity: Equatable {
            let device: UInt64
            let inode: UInt64
            let size: UInt64
            let modified: Date
        }
        let folder: URL
        let destination: URL
        let blobID: String
        private let prior: Identity?
        private let expectedBytes: Int64?
        var staging: URL { folder.appendingPathComponent("export.data") }
        private static func identity(_ url: URL) throws -> Identity? {
            let attributes: [FileAttributeKey:Any]
            do {
                attributes = try FileManager.default.attributesOfItem(atPath:url.path)
            } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
                return nil
            }
            guard attributes[.type] as? FileAttributeType == .typeRegular,
                  let device = attributes[.systemNumber] as? NSNumber,
                  let inode = attributes[.systemFileNumber] as? NSNumber,
                  let size = attributes[.size] as? NSNumber,
                  let modified = attributes[.modificationDate] as? Date else {
                throw CocoaError(.fileWriteNoPermission)
            }
            return Identity(device:device.uint64Value, inode:inode.uint64Value,
                            size:size.uint64Value, modified:modified)
        }
        init(_ destination: URL, _ blobID: String, length: Int64, replacing job: Transfer? = nil) throws {
            guard destination.isFileURL, !destination.hasDirectoryPath,
                  ["html", "htm", "json"].contains(destination.pathExtension.lowercased()),
                  blobID.hasPrefix("blob:") else { throw CocoaError(.fileWriteInvalidFileName) }
            let initial = try Self.identity(destination)
            if let job {
                guard job.blobID == blobID, job.destination == destination, job.prior == initial else {
                    throw CocoaError(.fileWriteFileExists)
                }
            }
            prior = initial
            self.destination = destination
            self.blobID = blobID
            expectedBytes = length > 0 ? length : nil
            folder = destination.deletingLastPathComponent()
                .appendingPathComponent(".yingzhi-export-" + UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                    attributes: [.posixPermissions: 0o700])
        }
        func clean() { try? FileManager.default.removeItem(at: folder) }
        func commit() throws {
            guard let file = try Self.identity(staging), file.size > 0,
                  expectedBytes.map({ file.size == UInt64($0) }) ?? true else {
                throw CocoaError(.fileReadCorruptFile)
            }
            guard try Self.identity(destination) == prior else { throw CocoaError(.fileWriteFileExists) }
            if prior == nil {
                // A file created after the panel closed must not be clobbered.
                try FileManager.default.moveItem(at:staging, to:destination)
            } else {
                _ = try FileManager.default.replaceItemAt(destination, withItemAt:staging)
            }
        }
    }

    private func targetURL(name: String, mime: String) -> URL? {
        let html = mime.lowercased() == "text/html"
        let json = mime.lowercased() == "application/json"
        guard html || json else { return nil }
        let panel = NSSavePanel()
        panel.title = html ? "保存独立播放包" : "保存 JSON 文件"
        panel.canCreateDirectories = true
        panel.allowedContentTypes = html ? [.html] : [.json]
        panel.allowsOtherFileTypes = false
        let stem = ((name as NSString).lastPathComponent as NSString).deletingPathExtension
        let banned = CharacterSet.controlCharacters.union(CharacterSet(charactersIn:"/\\:"))
        let cleaned = stem.components(separatedBy:banned).joined(separator:"_")
            .trimmingCharacters(in:.whitespacesAndNewlines.union(CharacterSet(charactersIn:".")))
        var safe = ""
        for character in cleaned {
            if safe.utf8.count + character.utf8.count > 200 { break }
            safe.append(character)
        }
        panel.nameFieldStringValue = (safe.isEmpty ? "洗小土互动影游" : safe) + (html ? ".html" : ".json")
        guard panel.runModal() == .OK, let url = panel.url, url.isFileURL else { return nil }
        let allowed = html ? ["html", "htm"] : ["json"]
        guard allowed.contains(url.pathExtension.lowercased()) else {
            notice("文件扩展名不匹配", "请重新选择文件名，保留保存面板提供的扩展名。")
            return nil
        }
        return url
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        guard ready, !stopped, !quitting, !exportBusy, navigationAction.request.url?.scheme == "blob" else {
            download.cancel { _ in }; return
        }
        exportBusy = true
        currentDownload = download
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard download === currentDownload else { completionHandler(nil); return }
        let mime = response.mimeType ?? ""
        let id = download.originalRequest?.url?.absoluteString ?? response.url?.absoluteString
        guard let id, id.hasPrefix("blob:"), ["text/html","application/json"].contains(mime.lowercased()) else {
            currentDownload = nil
            completionHandler(nil)
            beginRecovery(nil, expectedID: id)
            return
        }
        guard let destination = targetURL(name:suggestedFilename, mime:mime) else {
            currentDownload = nil
            exportBusy = false
            completionHandler(nil)
            return
        }
        do {
            let job = try Transfer(destination, id, length:response.expectedContentLength)
            transfer = job
            completionHandler(job.staging)
        } catch {
            currentDownload = nil
            exportBusy = false
            completionHandler(nil)
            notice("无法准备导出文件", error.localizedDescription)
        }
    }
    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(.cancel)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard download === currentDownload else { return }
        currentDownload = nil
        defer { transfer?.clean(); transfer = nil; exportBusy = false }
        guard let job = transfer else { return }
        do {
            try job.commit()
            clearPending(job.blobID)
        } catch {
            notice("导出写入失败", error.localizedDescription + "\n可用互动影游菜单中的「重新保存上次导出」重试。")
        }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard download === currentDownload else { return }
        currentDownload = nil
        let previous = transfer
        transfer = nil
        previous?.clean()
        let nsError = error as NSError
        if (nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled) ||
           (nsError.domain == NSCocoaErrorDomain && nsError.code == NSUserCancelledError) {
            exportBusy = false
            return
        }
        beginRecovery(previous, expectedID: previous?.blobID ?? download.originalRequest?.url?.absoluteString)
    }

    private func clearPending(_ id: String) {
        web.callAsyncJavaScript("return await globalThis.yingzhiPendingExport('clear', id, 0)",
            arguments: ["id":id], in: nil, in: .page) { _ in }
    }

    // The fallback stays entirely in-process. It only reads the most recent
    // synthetic HTML/JSON blob, in 512 KiB chunks, never project file paths.
    private func readPending(_ task: String, id: String, offset: Int = 0) async throws -> Any? {
        // Use the completion-handler overload explicitly. Some SDKs infer Void
        // for a call without a handler when WKWebView is an implicitly unwrapped property.
        try await withCheckedThrowingContinuation { continuation in
            web.callAsyncJavaScript("return await globalThis.yingzhiPendingExport(task, id, offset)",
                arguments:["id":id,"offset":offset,"task":task], in:nil, in:.page) { result in
                    continuation.resume(with: result)
                }
        }
    }
    private func beginRecovery(_ approved: Transfer?, expectedID: String?) {
        exportBusy = true
        Task { @MainActor in
            defer { self.exportBusy = false }
            do {
                let info = try await self.readPending("info", id:expectedID ?? "")
                guard let metadata = info as? [String:Any], let id = metadata["url"] as? String,
                      id.hasPrefix("blob:"), let name = metadata["name"] as? String,
                      let mime = metadata["type"] as? String,
                      ["application/json","text/html"].contains(mime.lowercased()),
                      let size = metadata["size"] as? Int, size > 0 else {
                    self.notice("没有可恢复的文件", "请先在工作台导出项目或玩家存档。")
                    return
                }
                guard let destination = approved?.destination ?? self.targetURL(name:name,mime:mime) else { return }
                let job = try Transfer(destination, id, length:Int64(size), replacing:approved)
                defer { job.clean() }
                guard FileManager.default.createFile(atPath:job.staging.path, contents:nil) else {
                    throw CocoaError(.fileWriteUnknown)
                }
                let sink = try FileHandle(forWritingTo:job.staging)
                var sinkClosed = false
                defer { if !sinkClosed { try? sink.close() } }
                var offset = 0
                while offset < size {
                    let part = try await self.readPending("chunk", id:id, offset:offset)
                    guard let payload = part as? String, let chunk = Data(base64Encoded:payload),
                          chunk.count == min(512*1024,size-offset) else { throw CocoaError(.fileReadCorruptFile) }
                    try sink.write(contentsOf:chunk)
                    offset += chunk.count
                }
                try sink.synchronize()
                try sink.close()
                sinkClosed = true
                try job.commit()
                self.clearPending(id)
            } catch {
                self.notice("无法重新保存文件",error.localizedDescription+"\n请重新导出，或选择另一个位置。")
            }
        }
    }
}
