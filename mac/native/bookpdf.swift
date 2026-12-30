import AppKit
import PDFKit
import Vision

func emit(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object, options: []) {
        FileHandle.standardOutput.write(data)
    }
}

func protectedPath(_ path: String) -> Bool {
    var scanned = ""
    for name in (path as NSString).pathComponents {
        let folded = name.precomposedStringWithCompatibilityMapping.replacingOccurrences(of: " ", with: "")
        if ["别动", "別動", "不要动", "不要動"].contains(where: folded.contains) { return true }
        scanned = (scanned as NSString).appendingPathComponent(name)
        var info = stat()
        if lstat(scanned, &info) != 0 || (info.st_mode & S_IFMT) == S_IFLNK { return true }
    }
    return false
}

func preview(of page: PDFPage) -> CGImage? {
    let rect = page.bounds(for: .cropBox)
    guard rect.width > 0 && rect.height > 0 else { return nil }
    let factor = 1500 / max(rect.width, rect.height)
    let size = NSSize(width: max(1, rect.width * factor), height: max(1, rect.height * factor))
    let thumb = page.thumbnail(of: size, for: .cropBox)
    var frame = NSRect(origin: .zero, size: thumb.size)
    guard let original = thumb.cgImage(forProposedRect: &frame, context: nil, hints: nil),
          let canvas = CGContext(data: nil, width: original.width, height: original.height, bitsPerComponent: 8,
                                 bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                 bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    let bounds = CGRect(x: 0, y: 0, width: original.width, height: original.height)
    canvas.setFillColor(CGColor(gray: 1, alpha: 1))
    canvas.fill(bounds)
    canvas.draw(original, in: bounds)
    return canvas.makeImage()
}

func shouldRecognize(_ text: String) -> Bool {
    let glyphs = text.unicodeScalars
    let meaningful = glyphs.filter { CharacterSet.letters.contains($0) && !(0xE000...0xF8FF).contains($0.value) }
    return meaningful.count < 44 || (meaningful.count < 160 && glyphs.count > 400)
}

func nearlyBlank(_ image: CGImage) -> Bool {
    let width = 160, height = 192
    var data = [UInt8](repeating: 255, count: width * height)
    return data.withUnsafeMutableBytes { buffer in
        guard let context = CGContext(data: buffer.baseAddress, width: width, height: height,
                                      bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                                      bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let pixels = buffer.bindMemory(to: UInt8.self)
        return pixels.lazy.filter { $0 < 169 }.prefix(72).count < 71
    }
}

func recognize(_ image: CGImage) -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
    request.usesLanguageCorrection = true
    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return (request.results ?? []).compactMap { obs -> String? in
            guard let best = obs.topCandidates(1).first, best.confidence >= 0.27 else { return nil }
            return best.string
        }.joined(separator: "\n")
    } catch { return "" }
}

let args = CommandLine.arguments
guard args.count == 5, let cursor = Int(args[2]), let limit = Int(args[3]), cursor >= 0, limit > 0,
      !protectedPath(args[1]) else { emit(["error":"unavailable"]); exit(1) }
let source = URL(fileURLWithPath: args[1])
guard let doc = PDFDocument(url: source), !doc.isLocked, doc.pageCount > 0 else {
    emit(["error":"无法解码此 PDF，或它需要密码。"]); exit(0)
}
let count = doc.pageCount
let output = URL(fileURLWithPath: args[4], isDirectory: true)
var anchors: [Int] = []
if count >= 12 {
    for fraction in [0.16, 0.43, 0.73] {
        let n = min(count - 1, max(2, Int(Double(count) * fraction)))
        if !anchors.contains(n) { anchors.append(n) }
    }
}
let sequence = anchors + (0..<count).filter { !anchors.contains($0) }
var results: [[String: Any]] = []
if cursor < count {
    for i in sequence[cursor..<min(count, cursor + min(limit, 12))] {
        autoreleasepool {
            var result: [String: Any] = ["page":i + 1]
            if let page = doc.page(at: i) {
                var text = String((page.string ?? "").prefix(45_000))
                var method = "原文摘录"
                if let img = preview(of: page) {
                    if shouldRecognize(text) {
                        let ocr = recognize(img)
                        if ocr.count > max(12, text.count / 2) {
                            text = ocr
                            method = "本机文字识别"
                        }
                    }
                    if text.unicodeScalars.filter({ CharacterSet.letters.contains($0) }).count < 3 && nearlyBlank(img) {
                        result["blank"] = true
                    }
                    let fileName = "p\(i+1).jpg"
                    let rep = NSBitmapImageRep(cgImage: img)
                    if let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.78]),
                       (try? data.write(to: output.appendingPathComponent(fileName), options: .atomic)) != nil {
                        result["image"] = fileName
                    }
                }
                result["text"] = text
                result["method"] = method
            }
            results.append(result)
        }
    }
}
emit(["total":count, "pages":results])
