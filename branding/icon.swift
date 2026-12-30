import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// Package the approved square PNG at the app's icon grid sizes. Never trace the artwork.
let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let input = directory.appendingPathComponent("Moon.png")
let source = CGImageSourceCreateWithURL(input as CFURL, nil)!
let artwork = CGImageSourceCreateImageAtIndex(source,0,nil)!
precondition(artwork.width == artwork.height)
let bitmap = CGImageAlphaInfo.premultipliedLast.rawValue
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
let linear = CGColorSpace(name: CGColorSpace.linearSRGB)!
func context(_ n: Int, _ cs: CGColorSpace) -> CGContext {
    let ctx = CGContext(data:nil,width:n,height:n,bitsPerComponent:8,bytesPerRow:4*n,space:cs,bitmapInfo:bitmap)!
    ctx.interpolationQuality = .high
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    return ctx
}
let master = context(artwork.width,linear)
master.draw(artwork,in:CGRect(x:0,y:0,width:artwork.width,height:artwork.height))
let linearArtwork = master.makeImage()!
func export(_ px:Int) {
    let small = px<=128
    let target = context(px,small ? linear:srgb)
    let side=CGFloat(px),inset=(side*0.055).rounded()
    let contour=CGRect(x:inset,y:inset,width:side-inset*2,height:side-inset*2)
    let radius=contour.width*0.233
    target.addPath(CGPath(roundedRect:contour,cornerWidth:radius,cornerHeight:radius,transform:nil))
    target.clip()
    target.draw(small ? linearArtwork:artwork,in:contour)
    let encoded=context(px,srgb)
    encoded.draw(target.makeImage()!,in:CGRect(x:0,y:0,width:side,height:side))
    let file=directory.appendingPathComponent("size-\(px).png")
    let output=CGImageDestinationCreateWithURL(file as CFURL,UTType.png.identifier as CFString,1,nil)!
    CGImageDestinationAddImage(output,encoded.makeImage()!,nil)
    precondition(CGImageDestinationFinalize(output))
}
for px in [16,24,32,48,64,96,128,256,512,1024] { export(px) }
let set = directory.appendingPathComponent("Studio.iconset",isDirectory:true)
try FileManager.default.createDirectory(at:set,withIntermediateDirectories:true)
for pts in [16,32,128,256,512] {
    for scale in [1,2] {
        let name="icon_\(pts)x\(pts)" + (scale==2 ? "@2x" : "") + ".png"
        try Data(contentsOf:directory.appendingPathComponent("size-\(pts*scale).png")).write(to:set.appendingPathComponent(name),options:.atomic)
    }
}
