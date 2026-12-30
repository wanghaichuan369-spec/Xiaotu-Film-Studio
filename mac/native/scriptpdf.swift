import AppKit
import PDFKit
import Vision

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message+"\n").utf8))
    exit(1)
}
guard CommandLine.arguments.count==2, let doc=PDFDocument(url:URL(fileURLWithPath:CommandLine.arguments[1])), !doc.isLocked else {
    fail("PDF 无法打开或受密码保护。")
}
guard doc.pageCount>0 else {fail("PDF 没有可读页面。")}
var missing=[Int]()
var result=[String]()
for index in 0..<doc.pageCount {
    autoreleasepool {
        guard let page=doc.page(at:index) else {missing.append(index+1);return}
        let original=page.string ?? ""
        let letters=original.unicodeScalars.filter{CharacterSet.alphanumerics.contains($0)}
        let privateChars=original.unicodeScalars.filter{(0xe000...0xf8ff).contains($0.value) || $0.value==0xfffd}
        if letters.count >= 10 && privateChars.count < max(2,letters.count/8) {
            result.append(original)
            return
        }
        let rect=page.bounds(for:.cropBox)
        if rect.width<=1 || rect.height<=1 {missing.append(index+1);return}
        let scale=1800/max(rect.width,rect.height)
        let image=page.thumbnail(of:NSSize(width:rect.width*scale,height:rect.height*scale),for:.cropBox)
        var frame=NSRect(origin:.zero,size:image.size)
        guard let cg=image.cgImage(forProposedRect:&frame,context:nil,hints:nil) else {missing.append(index+1);return}
        let req=VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.recognitionLanguages=["zh-Hans","zh-Hant","en-US"]
        req.usesLanguageCorrection=true
        do {try VNImageRequestHandler(cgImage:cg).perform([req])}
        catch {missing.append(index+1);return}
        let text=(req.results ?? []).compactMap{$0.topCandidates(1).first?.string}.joined(separator:"\n")
        if !text.isEmpty {result.append(text);return}
        if !original.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {result.append(original);return}
        // Truly empty pages are harmless. Report illustrated/illegible pages explicitly.
        let dim=128
        var pixels=[UInt8](repeating:255,count:dim*dim)
        let blank=pixels.withUnsafeMutableBytes { b -> Bool in
            guard let ctx=CGContext(data:b.baseAddress,width:dim,height:dim,bitsPerComponent:8,bytesPerRow:dim,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else{return false}
            ctx.setFillColor(gray:1,alpha:1);ctx.fill(CGRect(x:0,y:0,width:dim,height:dim))
            ctx.draw(cg,in:CGRect(x:0,y:0,width:dim,height:dim))
            return b.bindMemory(to:UInt8.self).filter{$0<185}.count < 25
        }
        if blank {result.append("")} else {missing.append(index+1)}
    }
}
if !missing.isEmpty {
    let pages=missing.map(String.init).joined(separator:"、")
    fail("第 "+pages+" 页缺少可识别文字。请导入可复制文字的 PDF，或把这些页的对白补入文本后导入。")
}
let text=result.joined(separator:"\n\n")
if text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {fail("PDF 全部页面均无可识别文字。")}
FileHandle.standardOutput.write(Data(text.utf8))
