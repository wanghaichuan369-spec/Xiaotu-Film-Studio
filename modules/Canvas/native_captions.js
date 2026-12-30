ObjC.import('AppKit');

// Draw the PNG overlay strips used by the local timeline's FFmpeg export.
function run(args) {
  $.NSApplication.sharedApplication;
  const json = $.NSString.stringWithContentsOfFileEncodingError(
    $(args[0]), $.NSUTF8StringEncoding, null);
  const request = JSON.parse(ObjC.unwrap(json));
  const {width, height, fontSize, bottom} = request;
  const maxWidth = Math.floor(width * 0.89);
  const paragraph = $.NSMutableParagraphStyle.alloc.init;
  paragraph.alignment = $.NSTextAlignmentCenter;
  paragraph.lineBreakMode = $.NSLineBreakByCharWrapping;
  const style = $.NSMutableDictionary.dictionary;
  style.setObjectForKey($.NSFont.boldSystemFontOfSize(fontSize), $.NSFontAttributeName);
  style.setObjectForKey($.NSColor.whiteColor, $.NSForegroundColorAttributeName);
  style.setObjectForKey($.NSColor.blackColor, $.NSStrokeColorAttributeName);
  style.setObjectForKey($(-4), $.NSStrokeWidthAttributeName);
  style.setObjectForKey(paragraph, $.NSParagraphStyleAttributeName);

  for (const item of request.items) {
    const bitmap = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null, width, height, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(bitmap));
    if (item.text) {
      const text = $(item.text);
      const bounds = text.boundingRectWithSizeOptionsAttributes($.NSMakeSize(maxWidth, 10000), 3, style);
      if (bounds.size.height + bottom > height) throw Error('同一时间字幕过多，请拆分字幕或减少重叠。');
      const lineWidth = Math.min(maxWidth, Math.ceil(bounds.size.width) + 2);
      const rect = $.NSMakeRect((width - lineWidth) / 2, bottom, lineWidth, Math.ceil(bounds.size.height) + 2);
      text.drawWithRectOptionsAttributes(rect, 3, style);
    }
    const png = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
    if (!png.writeToFileAtomically($(item.path), true)) throw Error('无法写入字幕图像。');
  }
}
