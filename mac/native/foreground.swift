import Foundation
import Vision
import CoreImage
import ImageIO
import UniformTypeIdentifiers

enum MaskError: Error { case unsupported, decode, empty, encode }

@available(macOS 14, *)
func extract(_ source: URL, _ output: URL) throws {
    guard let file = CGImageSourceCreateWithURL(source as CFURL, nil),
          let cg = CGImageSourceCreateThumbnailAtIndex(file, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 4096
          ] as CFDictionary) else { throw MaskError.decode }
    let handler = VNImageRequestHandler(cgImage: cg)
    let request = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([request])
    guard let result = request.results?.first, !result.allInstances.isEmpty else { throw MaskError.empty }
    let buffer = try result.generateMaskedImage(ofInstances: result.allInstances, from: handler, croppedToInstancesExtent: false)
    let image = CIImage(cvPixelBuffer: buffer)
    let context = CIContext()
    guard let resultImage = context.createCGImage(image, from: image.extent),
          let dest = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw MaskError.encode }
    CGImageDestinationAddImage(dest, resultImage, nil)
    if !CGImageDestinationFinalize(dest) { throw MaskError.encode }
}
do {
    guard CommandLine.arguments.count == 3 else { exit(2) }
    if #available(macOS 14, *) {
        try extract(URL(fileURLWithPath: CommandLine.arguments[1]), URL(fileURLWithPath: CommandLine.arguments[2]))
    } else { throw MaskError.unsupported }
} catch { exit(3) }
