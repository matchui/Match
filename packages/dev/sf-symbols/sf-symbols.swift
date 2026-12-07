import AppKit
import Foundation

let weights: [String: NSFont.Weight] = [
  "ultralight": .ultraLight,
  "thin": .thin,
  "light": .light,
  "regular": .regular,
  "medium": .medium,
  "semibold": .semibold,
  "bold": .bold,
  "heavy": .heavy,
  "black": .black,
]

func reply(_ object: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: object),
     let line = String(data: data, encoding: .utf8) {
    print(line)
    fflush(stdout)
  }
}

while let line = readLine(strippingNewline: true) {
  autoreleasepool {
    guard let data = line.data(using: .utf8),
          let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let name = req["name"] as? String,
          let ptNumber = req["pt"] as? NSNumber,
          let weightName = req["weight"] as? String,
          let weight = weights[weightName]
    else {
      reply(["ok": false, "error": "bad request"])
      return
    }

    let scale = CGFloat((req["scale"] as? NSNumber)?.doubleValue ?? 3)
    let pt = CGFloat(ptNumber.doubleValue)
    let cfg = NSImage.SymbolConfiguration(pointSize: pt, weight: weight)
    guard let base = NSImage(systemSymbolName: name, accessibilityDescription: nil),
          let img = base.withSymbolConfiguration(cfg) else {
      reply(["ok": false, "error": "unknown symbol"])
      return
    }

    let size = img.size
    guard size.width > 0, size.height > 0,
          let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: max(1, Int((size.width * scale).rounded())),
            pixelsHigh: max(1, Int((size.height * scale).rounded())),
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
          ) else {
      reply(["ok": false, "error": "bitmap allocation failed"])
      return
    }

    rep.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current?.imageInterpolation = .high
    img.draw(in: NSRect(origin: .zero, size: size))
    NSGraphicsContext.restoreGraphicsState()

    guard let png = rep.representation(using: .png, properties: [:]) else {
      reply(["ok": false, "error": "png encoding failed"])
      return
    }
    reply([
      "ok": true,
      "w": size.width,
      "h": size.height,
      "png": png.base64EncodedString(),
    ])
  }
}
