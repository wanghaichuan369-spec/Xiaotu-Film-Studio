import Foundation
import PDFKit
guard CommandLine.arguments.count == 2, let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])), !document.isLocked, document.allowsCopying, document.pageCount <= 1800 else {exit(1)}
var pages: [String] = []
for n in 0..<document.pageCount {
    autoreleasepool {
        pages.append(document.page(at: n)?.string?.trimmingCharacters(in:.whitespacesAndNewlines) ?? "")
    }
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:pages))

