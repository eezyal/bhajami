#!/usr/bin/env swift
import Foundation
import CoreGraphics
import ImageIO
import AppKit
import UniformTypeIdentifiers

struct ThemeSpec {
    let id: String
    let name: String
    let bgHex: String
    let inkHex: String
    let surfaceHex: String
    let sketchOpacity: CGFloat
}

let themes: [ThemeSpec] = [
    ThemeSpec(id: "dawn-warmth", name: "Dawn & Warmth", bgHex: "#FBF8F1", inkHex: "#B85A18", surfaceHex: "#F3ECE0", sketchOpacity: 0.13),
    ThemeSpec(id: "stillness-minimal", name: "Stillness & Min", bgHex: "#F8F9F7", inkHex: "#7A5E44", surfaceHex: "#EFECE6", sketchOpacity: 0.13),
    ThemeSpec(id: "evening-sanctuary", name: "Evening Sanct.", bgHex: "#121624", inkHex: "#E5B85C", surfaceHex: "#1C2236", sketchOpacity: 0.11),
    ThemeSpec(id: "heritage-reverence", name: "Heritage & Rev.", bgHex: "#FAF6F0", inkHex: "#7A1F2B", surfaceHex: "#F2E8DF", sketchOpacity: 0.12),
    ThemeSpec(id: "olive-faithful", name: "Olive & Faithful", bgHex: "#F5F7F2", inkHex: "#4C6B5C", surfaceHex: "#E6EAE2", sketchOpacity: 0.13),
    ThemeSpec(id: "terracotta-hope", name: "Terracotta Hope", bgHex: "#FAF3EB", inkHex: "#B85A3A", surfaceHex: "#EEE2D4", sketchOpacity: 0.13),
    ThemeSpec(id: "harmony-sky", name: "Harmony & Sky", bgHex: "#EDF2F7", inkHex: "#3D6E96", surfaceHex: "#DDE6ED", sketchOpacity: 0.13),
    ThemeSpec(id: "aethereal-lavender", name: "Aethereal Lav.", bgHex: "#2A2735", inkHex: "#C2B6E0", surfaceHex: "#3C394D", sketchOpacity: 0.12),
    ThemeSpec(id: "prashanthi-dawn", name: "Prashanthi Dawn", bgHex: "#FAF7F2", inkHex: "#B55413", surfaceHex: "#F2ECE1", sketchOpacity: 0.13),
    ThemeSpec(id: "prashanthi-dusk", name: "Prashanthi Dusk", bgHex: "#111521", inkHex: "#E8BE68", surfaceHex: "#1A2032", sketchOpacity: 0.11),
    ThemeSpec(id: "human-values-dawn", name: "Values · Dawn", bgHex: "#F9FAFC", inkHex: "#0D4C8B", surfaceHex: "#EEF3F8", sketchOpacity: 0.12),
    ThemeSpec(id: "human-values-dusk", name: "Values · Dusk", bgHex: "#0A192F", inkHex: "#F0822E", surfaceHex: "#112645", sketchOpacity: 0.11),
]

func parseHexRGB(_ hex: String) -> (UInt8, UInt8, UInt8) {
    let clean = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard clean.count == 6, let val = UInt32(clean, radix: 16) else {
        return (0, 0, 0)
    }
    return (UInt8((val >> 16) & 0xFF), UInt8((val >> 8) & 0xFF), UInt8(val & 0xFF))
}

func nsColor(_ hex: String, alpha: CGFloat = 1.0) -> NSColor {
    let (r, g, b) = parseHexRGB(hex)
    return NSColor(
        srgbRed: CGFloat(r) / 255.0,
        green: CGFloat(g) / 255.0,
        blue: CGFloat(b) / 255.0,
        alpha: alpha
    )
}

func smoothstep(_ edge0: Double, _ edge1: Double, _ x: Double) -> Double {
    let t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)
}

func writePNG(_ image: CGImage, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        throw NSError(domain: "SketchGen", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create PNG destination: \(url.path)"])
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) {
        throw NSError(domain: "SketchGen", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to write PNG: \(url.path)"])
    }
}

let args = CommandLine.arguments
let repoRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let inputPath = args.count > 1
    ? args[1]
    : "/Users/chax/.gemini/antigravity/brain/7edfdc96-cbf0-48fc-a905-29a165675882/.user_uploaded/media_1796241059986_ec49ebf6.jpg"
let previewOutPath = args.count > 2
    ? args[2]
    : "/Users/chax/.gemini/antigravity/brain/7edfdc96-cbf0-48fc-a905-29a165675882/sai-sketch-theme-previews.png"

let webOutDir = repoRoot.appendingPathComponent("apps/web/public/images/sketch")
let mobileOutDir = repoRoot.appendingPathComponent("apps/mobile/assets/sketch")

guard let srcProvider = CGDataProvider(url: URL(fileURLWithPath: inputPath) as CFURL),
      let rawSrcImage = CGImage(jpegDataProviderSource: srcProvider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else {
    fputs("Error: could not load input image at \(inputPath)\n", stderr)
    exit(1)
}

// Crop outer deckle edges slightly (2.6% left/right, 0.5% top/bottom) so torn paper borders vanish cleanly
let cropRect = CGRect(
    x: round(Double(rawSrcImage.width) * 0.026),
    y: round(Double(rawSrcImage.height) * 0.004),
    width: round(Double(rawSrcImage.width) * 0.948),
    height: round(Double(rawSrcImage.height) * 0.992)
)
guard let croppedImage = rawSrcImage.cropping(to: cropRect) else {
    fputs("Error: failed to crop source image\n", stderr)
    exit(1)
}

let targetSize = 768
let colorSpace = CGColorSpaceCreateDeviceRGB()
let bytesPerPixel = 4
let bytesPerRow = targetSize * bytesPerPixel

var srcPixels = [UInt8](repeating: 0, count: targetSize * targetSize * bytesPerPixel)
guard let resizeCtx = CGContext(
    data: &srcPixels,
    width: targetSize,
    height: targetSize,
    bitsPerComponent: 8,
    bytesPerRow: bytesPerRow,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
    fputs("Error: failed to create resize context\n", stderr)
    exit(1)
}
resizeCtx.interpolationQuality = .high
resizeCtx.draw(croppedImage, in: CGRect(x: 0, y: 0, width: targetSize, height: targetSize))

// Precompute per-pixel ink density [0..1]
var inkMap = [Double](repeating: 0.0, count: targetSize * targetSize)
for y in 0..<targetSize {
    let yn = Double(y) / Double(targetSize - 1)
    let fadeTop = smoothstep(0.0, 0.045, yn)
    let fadeBottom = smoothstep(0.0, 0.055, 1.0 - yn)
    for x in 0..<targetSize {
        let xn = Double(x) / Double(targetSize - 1)
        let fadeLeft = smoothstep(0.0, 0.08, xn)
        let fadeRight = smoothstep(0.0, 0.08, 1.0 - xn)
        let edgeMask = fadeLeft * fadeRight * fadeTop * fadeBottom

        let idx = (y * targetSize + x) * 4
        let r = Double(srcPixels[idx]) / 255.0
        let g = Double(srcPixels[idx + 1]) / 255.0
        let b = Double(srcPixels[idx + 2]) / 255.0
        let luma = 0.299 * r + 0.587 * g + 0.114 * b

        // Off-white textured paper sits around ~0.91-0.96; remove paper cleanly while keeping graphite strokes crisp
        let rawInk = max(0.0, min(1.0, (0.895 - luma) / 0.66))
        let curved = rawInk > 0.0 ? pow(rawInk, 0.80) : 0.0
        inkMap[y * targetSize + x] = max(0.0, min(1.0, curved * edgeMask))
    }
}

var renderedByTheme: [String: CGImage] = [:]

for theme in themes {
    let (ir, ig, ib) = parseHexRGB(theme.inkHex)
    var outPixels = [UInt8](repeating: 0, count: targetSize * targetSize * bytesPerPixel)
    for i in 0..<(targetSize * targetSize) {
        let a = inkMap[i]
        let aByte = UInt8(max(0, min(255, Int((a * 255.0).rounded()))))
        let idx = i * 4
        // Premultiplied RGBA for CGImageAlphaInfo.premultipliedLast
        outPixels[idx] = UInt8((Double(ir) * a).rounded())
        outPixels[idx + 1] = UInt8((Double(ig) * a).rounded())
        outPixels[idx + 2] = UInt8((Double(ib) * a).rounded())
        outPixels[idx + 3] = aByte
    }
    guard let outCtx = CGContext(
        data: &outPixels,
        width: targetSize,
        height: targetSize,
        bitsPerComponent: 8,
        bytesPerRow: bytesPerRow,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let outImg = outCtx.makeImage() else {
        fputs("Error: failed to create output image for \(theme.id)\n", stderr)
        exit(1)
    }

    let fileName = "sai-sketch-\(theme.id).png"
    try writePNG(outImg, to: webOutDir.appendingPathComponent(fileName))
    try writePNG(outImg, to: mobileOutDir.appendingPathComponent(fileName))
    renderedByTheme[theme.id] = outImg
}

// Generate 4x3 contact sheet preview artifact for visual inspection
let cols = 4
let rows = 3
let cardW = 360
let cardH = 380
let gap = 24
let pad = 28
let headerH = 56
let sheetW = pad * 2 + cols * cardW + (cols - 1) * gap
let sheetH = pad * 2 + headerH + rows * cardH + (rows - 1) * gap

let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: sheetW,
    pixelsHigh: sheetH,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!
NSGraphicsContext.saveGraphicsState()
let nsCtx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = nsCtx

NSColor(srgbRed: 0.94, green: 0.93, blue: 0.91, alpha: 1.0).setFill()
NSRect(x: 0, y: 0, width: sheetW, height: sheetH).fill()

let titleAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 22, weight: .bold),
    .foregroundColor: NSColor(srgbRed: 0.16, green: 0.14, blue: 0.12, alpha: 1.0),
]
"bhaJami — 12 Theme Translucent Sketch Background Previews".draw(
    at: NSPoint(x: pad, y: sheetH - pad - 34),
    withAttributes: titleAttrs
)

for (index, theme) in themes.enumerated() {
    let col = index % cols
    let row = index / cols
    let x = pad + col * (cardW + gap)
    let y = sheetH - pad - headerH - (row + 1) * cardH - row * gap
    let cardRect = NSRect(x: x, y: y, width: cardW, height: cardH)
    let cardPath = NSBezierPath(roundedRect: cardRect, xRadius: 18, yRadius: 18)

    nsColor(theme.bgHex).setFill()
    cardPath.fill()

    NSGraphicsContext.saveGraphicsState()
    cardPath.addClip()

    if let cgImg = renderedByTheme[theme.id] {
        let sketchRect = NSRect(x: x + 22, y: y + 52, width: cardW - 44, height: cardW - 44)
        let nsImg = NSImage(cgImage: cgImg, size: NSSize(width: targetSize, height: targetSize))
        // Render at ~0.26 on contact sheet so subtle watercolor/pencil strokes are easy to inspect visually
        nsImg.draw(in: sketchRect, from: .zero, operation: .sourceOver, fraction: min(0.32, theme.sketchOpacity * 2.1))
    }

    // Bottom info footer strip in theme's surface color
    let footerRect = NSRect(x: x, y: y, width: cardW, height: 52)
    nsColor(theme.surfaceHex, alpha: 0.92).setFill()
    footerRect.fill()

    let labelAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: 13, weight: .bold),
        .foregroundColor: nsColor(theme.inkHex),
    ]
    let subAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular),
        .foregroundColor: nsColor(theme.inkHex, alpha: 0.85),
    ]
    theme.name.draw(at: NSPoint(x: x + 14, y: y + 27), withAttributes: labelAttrs)
    "\(theme.id)  ink \(theme.inkHex)  alpha \(String(format: "%.2f", theme.sketchOpacity))".draw(
        at: NSPoint(x: x + 14, y: y + 10),
        withAttributes: subAttrs
    )
    NSGraphicsContext.restoreGraphicsState()

    nsColor(theme.inkHex, alpha: 0.25).setStroke()
    cardPath.lineWidth = 1.5
    cardPath.stroke()
}

NSGraphicsContext.restoreGraphicsState()
if let sheetCG = rep.cgImage {
    try writePNG(sheetCG, to: URL(fileURLWithPath: previewOutPath))
}

print("Generated 12 theme PNGs in \(webOutDir.path) and \(mobileOutDir.path), plus preview sheet at \(previewOutPath)")
