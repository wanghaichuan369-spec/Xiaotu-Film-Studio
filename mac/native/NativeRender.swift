import Cocoa
import Foundation
import WebKit

// Render the same canvas program as the editor into a length-prefixed JPEG stream.
final class FrameWorker: NSObject, WKNavigationDelegate {
    let root: URL
    let width: Int
    let height: Int
    let frames: Int
    let shot: [String:Any]
    let web: WKWebView
    var index = 0
    var alarm: DispatchWorkItem?
    init(root:URL,width:Int,height:Int,frames:Int,shot:[String:Any]) {
        self.root=root; self.width=width; self.height=height; self.frames=frames;self.shot=shot
        let cfg=WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        web=WKWebView(frame:NSRect(x:0,y:0,width:640,height:360),configuration:cfg)
        super.init()
        web.navigationDelegate=self
    }
    func start() {
        resetTimeout()
        web.loadFileURL(root.appendingPathComponent("frames.html"),allowingReadAccessTo:root)
    }
    func resetTimeout() {
        alarm?.cancel()
        let t=DispatchWorkItem { self.fail("渲染进程在当前帧等待超时。") }
        alarm=t;DispatchQueue.main.asyncAfter(deadline:.now()+90,execute:t)
    }
    func fail(_ text:String)->Never {
        FileHandle.standardError.write(Data((text+"\n").utf8));exit(1)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error.localizedDescription) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {fail(error.localizedDescription)}
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail("WebKit 画面进程退出。") }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let pic = ["reference.png","reference.jpg","reference.webp","reference.gif","reference.tiff","reference.jpeg"].first { FileManager.default.fileExists(atPath:root.appendingPathComponent($0).path) } ?? ""
        var imageDataURL=""
        if !pic.isEmpty {
            let url=root.appendingPathComponent(pic)
            let format=url.pathExtension=="jpg" ? "jpeg" : url.pathExtension
            do { imageDataURL="data:image/"+format+";base64,"+(try Data(contentsOf:url)).base64EncodedString() }
            catch { fail("无法读取参考图。") }
        }
        let js="""
        if(!window.BoardRender || !BoardRender.draw)throw Error("分镜渲染器未加载");
        window.scene=shot;
        window.cv=document.querySelector("canvas");cv.width=w;cv.height=h;
        window.plate=null;
        if(picture){const img=new Image();img.src=picture;await img.decode();window.plate=img;}
        return true;
        """
        web.callAsyncJavaScript(js,arguments:["shot":shot,"w":width,"h":height,"picture":imageDataURL],in:nil,in:.page){ result in
            switch result {case .failure(let e):self.fail((e as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? e.localizedDescription);case .success: self.nextFrame()}
        }
    }
    func nextFrame(){
        if index==frames {exit(0)}
        resetTimeout()
        let js="""
        BoardRender.draw(cv,scene,t,plate);return cv.toDataURL('image/jpeg',0.94).split(',')[1];
        """
        let t=frames<=1 ? 0.0 : Double(index)/Double(frames-1)
        web.callAsyncJavaScript(js,arguments:["t":t],in:nil,in:.page){result in
            switch result{
            case .failure(let e):self.fail((e as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? e.localizedDescription)
            case .success(let raw):
                guard let s=raw as? String,let data=Data(base64Encoded:s),data.count>200 else{self.fail("分镜帧编码失败。")}
                var length=UInt32(data.count).bigEndian
                let header=Data(bytes:&length,count:4)
                FileHandle.standardOutput.write(header);FileHandle.standardOutput.write(data)
                self.index += 1
                DispatchQueue.main.async { self.nextFrame() }
            }
        }
    }
}
let args=CommandLine.arguments
guard args.count==5,let w=Int(args[2]),let h=Int(args[3]),let n=Int(args[4]),n>0 else{exit(2)}
let root=URL(fileURLWithPath:args[1],isDirectory:true)
do {
    let shotData=try Data(contentsOf:root.appendingPathComponent("shot.json"))
    guard let shot=try JSONSerialization.jsonObject(with:shotData) as? [String:Any] else{exit(2)}
    let app=NSApplication.shared;app.setActivationPolicy(.prohibited)
    let worker=FrameWorker(root:root,width:w,height:h,frames:n,shot:shot)
    worker.start(); withExtendedLifetime(worker){app.run()}
} catch {FileHandle.standardError.write(Data(error.localizedDescription.utf8));exit(1)}
