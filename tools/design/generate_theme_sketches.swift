#!/usr/bin/env swift
import Foundation
import CoreGraphics
import CoreVideo
import ImageIO
import AppKit
import Vision
import UniformTypeIdentifiers

struct SketchSpec {
    let id: String
    let label: String
    let inputFile: String
    let cropMarginX: Double
    let cropMarginY: Double
}

struct ThemePreviewSpec {
    let id: String
    let name: String
    let bgHex: String
    let surfaceHex: String
    let inkHex: String
    let opacity: CGFloat
    let isDark: Bool
}

let sketches: [SketchSpec] = [
    SketchSpec(id: "01-krishna-idol", label: "01 · Krishna Idol", inputFile: "sketch-01-krishna-idol.jpg", cropMarginX: 0.026, cropMarginY: 0.005),
    SketchSpec(id: "02-double-abhaya", label: "02 · Double Abhaya", inputFile: "sketch-02-double-abhaya.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "03-chin-rest-smile", label: "03 · Chin Rest Smile", inputFile: "sketch-03-chin-rest-smile.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "04-serene-closeup", label: "04 · Serene Closeup", inputFile: "sketch-04-serene-closeup.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "05-radiant-joy", label: "05 · Radiant Joy", inputFile: "sketch-05-radiant-joy.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "06-contemplative-hand", label: "06 · Contemplative Hand", inputFile: "sketch-06-contemplative-hand.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "07-lingam-darshan", label: "07 · Lingam Darshan", inputFile: "sketch-07-lingam-darshan.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "08-abhaya-letter", label: "08 · Abhaya & Letters", inputFile: "sketch-08-abhaya-letter.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "09-walking-shadow", label: "09 · Walking Profile", inputFile: "sketch-09-walking-shadow.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "10-young-sai-standing", label: "10 · Standing Darshan", inputFile: "sketch-10-young-sai-standing.jpg", cropMarginX: 0.01, cropMarginY: 0.005),
    SketchSpec(id: "11-blessing-smile-closeup", label: "11 · Raised Abhaya Smile", inputFile: "sketch-11-blessing-smile-closeup.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "12-serene-listening", label: "12 · Serene Listening", inputFile: "sketch-12-serene-listening.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "13-ecstatic-bhajan", label: "13 · Ecstatic Bhajan", inputFile: "sketch-13-ecstatic-bhajan.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
    SketchSpec(id: "14-silence-contemplation", label: "14 · Silent Contemplation", inputFile: "sketch-14-silence-contemplation.jpg", cropMarginX: 0.01, cropMarginY: 0.01),
]

let showcaseThemes: [ThemePreviewSpec] = [
    ThemePreviewSpec(id: "prashanthi-dawn", name: "Prashanthi Dawn", bgHex: "#FAF7F2", surfaceHex: "#F2ECE1", inkHex: "#B55413", opacity: 0.15, isDark: false),
    ThemePreviewSpec(id: "prashanthi-dusk", name: "Prashanthi Dusk", bgHex: "#111521", surfaceHex: "#1A2032", inkHex: "#E8BE68", opacity: 0.15, isDark: true),
    ThemePreviewSpec(id: "human-values-dawn", name: "Values · Dawn", bgHex: "#F9FAFC", surfaceHex: "#EEF3F8", inkHex: "#0D4C8B", opacity: 0.14, isDark: false),
    ThemePreviewSpec(id: "human-values-dusk", name: "Values · Dusk", bgHex: "#0A192F", surfaceHex: "#112645", inkHex: "#F0822E", opacity: 0.15, isDark: true),
    ThemePreviewSpec(id: "dawn-warmth", name: "Dawn & Warmth", bgHex: "#FBF8F1", surfaceHex: "#F3ECE0", inkHex: "#B85A18", opacity: 0.15, isDark: false),
    ThemePreviewSpec(id: "evening-sanctuary", name: "Evening Sanct.", bgHex: "#121624", surfaceHex: "#1C2236", inkHex: "#E5B85C", opacity: 0.15, isDark: true),
    ThemePreviewSpec(id: "heritage-reverence", name: "Heritage & Rev.", bgHex: "#FAF6F0", surfaceHex: "#F2E8DF", inkHex: "#7A1F2B", opacity: 0.14, isDark: false),
    ThemePreviewSpec(id: "olive-faithful", name: "Olive Faithful", bgHex: "#F5F7F2", surfaceHex: "#E6EAE2", inkHex: "#4C6B5C", opacity: 0.15, isDark: false),
    ThemePreviewSpec(id: "aethereal-lavender", name: "Aethereal Lav.", bgHex: "#2A2735", surfaceHex: "#3C394D", inkHex: "#C2B6E0", opacity: 0.15, isDark: true),
]

let darkGalleryThemes: [ThemePreviewSpec] = [
    ThemePreviewSpec(id: "prashanthi-dusk", name: "Prashanthi Dusk", bgHex: "#111521", surfaceHex: "#1A2032", inkHex: "#E8BE68", opacity: 0.15, isDark: true),
    ThemePreviewSpec(id: "human-values-dusk", name: "Values · Dusk", bgHex: "#0A192F", surfaceHex: "#112645", inkHex: "#F0822E", opacity: 0.15, isDark: true),
    ThemePreviewSpec(id: "evening-sanctuary", name: "Evening Sanct.", bgHex: "#121624", surfaceHex: "#1C2236", inkHex: "#E5B85C", opacity: 0.15, isDark: true),
    ThemePreviewSpec(id: "aethereal-lavender", name: "Aethereal Lav.", bgHex: "#2A2735", surfaceHex: "#3C394D", inkHex: "#C2B6E0", opacity: 0.15, isDark: true),
]

func parseHexRGB(_ hex: String) -> (UInt8, UInt8, UInt8) {
    let clean = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard clean.count == 6, let val = UInt32(clean, radix: 16) else { return (0, 0, 0) }
    return (UInt8((val >> 16) & 0xFF), UInt8((val >> 8) & 0xFF), UInt8(val & 0xFF))
}

func nsColor(_ hex: String, alpha: CGFloat = 1.0) -> NSColor {
    let (r, g, b) = parseHexRGB(hex)
    return NSColor(srgbRed: CGFloat(r) / 255.0, green: CGFloat(g) / 255.0, blue: CGFloat(b) / 255.0, alpha: alpha)
}

func smoothstep(_ edge0: Double, _ edge1: Double, _ x: Double) -> Double {
    let t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)
}

func loadCGImage(at path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

func writePNG(_ image: CGImage, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        throw NSError(domain: "SketchGen", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create PNG dest: \(url.path)"])
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) {
        throw NSError(domain: "SketchGen", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to write PNG: \(url.path)"])
    }
}

func extractResizedMask(from pixelBuffer: CVPixelBuffer, targetSize: Int) -> [Double]? {
    CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

    let w = CVPixelBufferGetWidth(pixelBuffer)
    let h = CVPixelBufferGetHeight(pixelBuffer)
    let bpr = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let fmt = CVPixelBufferGetPixelFormatType(pixelBuffer)
    guard let base = CVPixelBufferGetBaseAddress(pixelBuffer), w > 0, h > 0 else {
        return nil
    }

    var raw = [Double](repeating: 0.0, count: w * h)
    if fmt == kCVPixelFormatType_OneComponent32Float {
        for y in 0..<h {
            let rowPtr = base.advanced(by: y * bpr).assumingMemoryBound(to: Float32.self)
            for x in 0..<w {
                raw[y * w + x] = max(0.0, min(1.0, Double(rowPtr[x])))
            }
        }
    } else if fmt == kCVPixelFormatType_OneComponent8 {
        for y in 0..<h {
            let rowPtr = base.advanced(by: y * bpr).assumingMemoryBound(to: UInt8.self)
            for x in 0..<w {
                raw[y * w + x] = Double(rowPtr[x]) / 255.0
            }
        }
    } else if fmt == kCVPixelFormatType_32BGRA || fmt == kCVPixelFormatType_32RGBA {
        for y in 0..<h {
            let rowPtr = base.advanced(by: y * bpr).assumingMemoryBound(to: UInt8.self)
            for x in 0..<w {
                raw[y * w + x] = Double(rowPtr[x * 4]) / 255.0
            }
        }
    } else {
        return nil
    }

    if w == targetSize && h == targetSize {
        return raw
    }

    var out = [Double](repeating: 0.0, count: targetSize * targetSize)
    for y in 0..<targetSize {
        let sy = (Double(y) + 0.5) * Double(h) / Double(targetSize) - 0.5
        let y0 = max(0, min(h - 1, Int(floor(sy))))
        let y1 = max(0, min(h - 1, y0 + 1))
        let wy = max(0.0, min(1.0, sy - Double(y0)))
        for x in 0..<targetSize {
            let sx = (Double(x) + 0.5) * Double(w) / Double(targetSize) - 0.5
            let x0 = max(0, min(w - 1, Int(floor(sx))))
            let x1 = max(0, min(w - 1, x0 + 1))
            let wx = max(0.0, min(1.0, sx - Double(x0)))
            let v00 = raw[y0 * w + x0]
            let v10 = raw[y0 * w + x1]
            let v01 = raw[y1 * w + x0]
            let v11 = raw[y1 * w + x1]
            let v0 = v00 * (1.0 - wx) + v10 * wx
            let v1 = v01 * (1.0 - wx) + v11 * wx
            out[y * targetSize + x] = v0 * (1.0 - wy) + v1 * wy
        }
    }
    return out
}

func extractVisionForegroundMask(_ cgImage: CGImage, targetSize: Int) -> [Double] {
    if #available(macOS 14.0, *) {
        let req = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        do {
            try handler.perform([req])
            if let obs = req.results?.first, !obs.allInstances.isEmpty {
                let pb = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler)
                if let mask = extractResizedMask(from: pb, targetSize: targetSize) {
                    let coverage = mask.reduce(0.0, +) / Double(mask.count)
                    if coverage > 0.02 {
                        return mask
                    }
                }
            }
        } catch {
            // Fall through to person segmentation
        }
    }

    let personReq = VNGeneratePersonSegmentationRequest()
    personReq.qualityLevel = .accurate
    personReq.outputPixelFormat = kCVPixelFormatType_OneComponent8
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    do {
        try handler.perform([personReq])
        if let pb = personReq.results?.first?.pixelBuffer,
           let mask = extractResizedMask(from: pb, targetSize: targetSize) {
            return mask
        }
    } catch {
        // Fall through to empty mask
    }

    return [Double](repeating: 0.0, count: targetSize * targetSize)
}

func dilateBinary(_ mask: [Bool], size: Int, radius: Int) -> [Bool] {
    var horiz = [Bool](repeating: false, count: size * size)
    for y in 0..<size {
        var acc = [Int](repeating: 0, count: size + 1)
        let row = y * size
        for x in 0..<size {
            acc[x + 1] = acc[x] + (mask[row + x] ? 1 : 0)
        }
        for x in 0..<size {
            let x0 = max(0, x - radius)
            let x1 = min(size - 1, x + radius)
            horiz[row + x] = (acc[x1 + 1] - acc[x0]) > 0
        }
    }
    var out = [Bool](repeating: false, count: size * size)
    var colAcc = [Int](repeating: 0, count: size + 1)
    for x in 0..<size {
        colAcc[0] = 0
        for y in 0..<size {
            colAcc[y + 1] = colAcc[y] + (horiz[y * size + x] ? 1 : 0)
        }
        for y in 0..<size {
            let y0 = max(0, y - radius)
            let y1 = min(size - 1, y + radius)
            out[y * size + x] = (colAcc[y1 + 1] - colAcc[y0]) > 0
        }
    }
    return out
}

func erodeBinary(_ mask: [Bool], size: Int, radius: Int) -> [Bool] {
    let inv = mask.map { !$0 }
    let dilInv = dilateBinary(inv, size: size, radius: radius)
    return dilInv.map { !$0 }
}

func floodFillInterior(_ mask: [Bool], size: Int) -> [Bool] {
    var exterior = [Bool](repeating: false, count: size * size)
    var queue = [Int]()
    queue.reserveCapacity(size * size / 4)

    func enqueueIfBg(_ idx: Int) {
        if !mask[idx] && !exterior[idx] {
            exterior[idx] = true
            queue.append(idx)
        }
    }

    for x in 0..<size {
        enqueueIfBg(x)
        enqueueIfBg((size - 1) * size + x)
    }
    for y in 0..<size {
        enqueueIfBg(y * size)
        enqueueIfBg(y * size + (size - 1))
    }

    var head = 0
    while head < queue.count {
        let idx = queue[head]
        head += 1
        let y = idx / size
        let x = idx % size
        if x > 0 { enqueueIfBg(idx - 1) }
        if x + 1 < size { enqueueIfBg(idx + 1) }
        if y > 0 { enqueueIfBg(idx - size) }
        if y + 1 < size { enqueueIfBg(idx + size) }
    }

    return exterior.map { !$0 }
}

func morphologicalClosedInteriorMask(inkMap: [Double], size: Int, threshold: Double, dilateRadius: Int, erodeRadius: Int) -> [Double] {
    let binary = inkMap.map { $0 > threshold }
    let dilated = dilateBinary(binary, size: size, radius: dilateRadius)
    let filled = floodFillInterior(dilated, size: size)
    let eroded = erodeBinary(filled, size: size, radius: erodeRadius)
    return eroded.map { $0 ? 1.0 : 0.0 }
}

func separableBoxBlurPass(_ input: [Double], size: Int, radius: Int) -> [Double] {
    guard radius > 0 else { return input }
    var horiz = [Double](repeating: 0.0, count: size * size)
    var acc = [Double](repeating: 0.0, count: size + 1)
    for y in 0..<size {
        let row = y * size
        acc[0] = 0.0
        for x in 0..<size {
            acc[x + 1] = acc[x] + input[row + x]
        }
        for x in 0..<size {
            let x0 = max(0, x - radius)
            let x1 = min(size - 1, x + radius)
            horiz[row + x] = (acc[x1 + 1] - acc[x0]) / Double(x1 - x0 + 1)
        }
    }
    var out = [Double](repeating: 0.0, count: size * size)
    for x in 0..<size {
        acc[0] = 0.0
        for y in 0..<size {
            acc[y + 1] = acc[y] + horiz[y * size + x]
        }
        for y in 0..<size {
            let y0 = max(0, y - radius)
            let y1 = min(size - 1, y + radius)
            out[y * size + x] = (acc[y1 + 1] - acc[y0]) / Double(y1 - y0 + 1)
        }
    }
    return out
}

func gaussianApproxBlur(_ input: [Double], size: Int, radius: Int) -> [Double] {
    var buf = separableBoxBlurPass(input, size: size, radius: radius)
    buf = separableBoxBlurPass(buf, size: size, radius: radius)
    return separableBoxBlurPass(buf, size: size, radius: radius)
}

let repoRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let blackDir = repoRoot.appendingPathComponent("tools/design/sketches-black")
let webSketchDir = repoRoot.appendingPathComponent("apps/web/public/images/sketch")
let mobileSketchDir = repoRoot.appendingPathComponent("apps/mobile/assets/sketch")
let artifactDir = URL(fileURLWithPath: "/Users/chax/.gemini/antigravity/brain/7edfdc96-cbf0-48fc-a905-29a165675882")

// Remove old 12x per-theme files if present
for dir in [webSketchDir, mobileSketchDir] {
    if let existing = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
        for url in existing where url.lastPathComponent.hasPrefix("sai-sketch-") && url.pathExtension == "png" {
            try? FileManager.default.removeItem(at: url)
        }
    }
}

let targetSize = 768
let colorSpace = CGColorSpaceCreateDeviceRGB()
let bytesPerPixel = 4
let bytesPerRow = targetSize * bytesPerPixel

struct ProcessedSketch {
    let spec: SketchSpec
    let blackOnWhite: CGImage
    let inkMap: [Double]
    let darkAlphaMap: [Double]
}

var processed: [ProcessedSketch] = []

for spec in sketches {
    let inputPath = blackDir.appendingPathComponent(spec.inputFile).path
    guard let rawImg = loadCGImage(at: inputPath) else {
        fputs("Error: could not load \(inputPath)\n", stderr)
        exit(1)
    }

    let cw = round(Double(rawImg.width) * (1.0 - 2.0 * spec.cropMarginX))
    let ch = round(Double(rawImg.height) * (1.0 - 2.0 * spec.cropMarginY))
    let cropRect = CGRect(
        x: round(Double(rawImg.width) * spec.cropMarginX),
        y: round(Double(rawImg.height) * spec.cropMarginY),
        width: cw,
        height: ch
    )
    guard let cropped = rawImg.cropping(to: cropRect) else {
        fputs("Error: failed to crop \(spec.inputFile)\n", stderr)
        exit(1)
    }

    // Aspect-fit centered on pure #FFFFFF white 768x768 canvas so portraits never stretch
    var srcPixels = [UInt8](repeating: 255, count: targetSize * targetSize * bytesPerPixel)
    guard let fitCtx = CGContext(
        data: &srcPixels,
        width: targetSize,
        height: targetSize,
        bitsPerComponent: 8,
        bytesPerRow: bytesPerRow,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        exit(1)
    }
    fitCtx.setFillColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0)
    fitCtx.fill(CGRect(x: 0, y: 0, width: targetSize, height: targetSize))

    let scale = min(Double(targetSize) / cw, Double(targetSize) / ch)
    let drawW = cw * scale
    let drawH = ch * scale
    let drawX = (Double(targetSize) - drawW) * 0.5
    let drawY = (Double(targetSize) - drawH) * 0.5
    fitCtx.interpolationQuality = .high
    fitCtx.draw(cropped, in: CGRect(x: drawX, y: drawY, width: drawW, height: drawH))

    var edgeMasks = [Double](repeating: 0.0, count: targetSize * targetSize)
    var inkMap = [Double](repeating: 0.0, count: targetSize * targetSize)
    var maskPixels = [UInt8](repeating: 0, count: targetSize * targetSize * bytesPerPixel)
    var whiteBgPixels = [UInt8](repeating: 255, count: targetSize * targetSize * bytesPerPixel)

    for y in 0..<targetSize {
        let yn = Double(y) / Double(targetSize - 1)
        let fadeTop = smoothstep(0.0, 0.045, yn)
        let fadeBottom = smoothstep(0.0, 0.055, 1.0 - yn)
        for x in 0..<targetSize {
            let xn = Double(x) / Double(targetSize - 1)
            let fadeLeft = smoothstep(0.0, 0.06, xn)
            let fadeRight = smoothstep(0.0, 0.06, 1.0 - xn)
            let edgeMask = fadeLeft * fadeRight * fadeTop * fadeBottom
            edgeMasks[y * targetSize + x] = edgeMask

            let idx = (y * targetSize + x) * 4
            let r = Double(srcPixels[idx]) / 255.0
            let g = Double(srcPixels[idx + 1]) / 255.0
            let b = Double(srcPixels[idx + 2]) / 255.0
            let luma = 0.299 * r + 0.587 * g + 0.114 * b

            // Cleanly eliminate off-white paper grain (>= 0.90) while preserving fine graphite strokes
            let rawInk = max(0.0, min(1.0, (0.90 - luma) / 0.68))
            let curved = rawInk > 0.0 ? pow(rawInk, 0.80) : 0.0
            let finalInk = max(0.0, min(1.0, curved * edgeMask))
            inkMap[y * targetSize + x] = finalInk

            let aByte = UInt8(max(0, min(255, Int((finalInk * 255.0).rounded()))))
            // Light-mode pure black (#000000) stroke alpha mask
            maskPixels[idx] = 0
            maskPixels[idx + 1] = 0
            maskPixels[idx + 2] = 0
            maskPixels[idx + 3] = aByte

            // Clean black graphite on solid pure white (#FFFFFF) for user's master black gallery
            let grayByte = UInt8(max(0, min(255, Int(((1.0 - finalInk) * 255.0).rounded()))))
            whiteBgPixels[idx] = grayByte
            whiteBgPixels[idx + 1] = grayByte
            whiteBgPixels[idx + 2] = grayByte
            whiteBgPixels[idx + 3] = 255
        }
    }

    guard let maskCtx = CGContext(
        data: &maskPixels, width: targetSize, height: targetSize, bitsPerComponent: 8,
        bytesPerRow: bytesPerRow, space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let maskImg = maskCtx.makeImage(),
    let bwCtx = CGContext(
        data: &whiteBgPixels, width: targetSize, height: targetSize, bitsPerComponent: 8,
        bytesPerRow: bytesPerRow, space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let bwImg = bwCtx.makeImage() else {
        exit(1)
    }

    // Generate Positive Chiaroscuro Dark-Mode Alpha Mask
    let fgVision = extractVisionForegroundMask(bwImg, targetSize: targetSize)
    let isScenic01 = spec.id == "01-krishna-idol"
    let closedThreshold = isScenic01 ? 0.22 : 0.08
    let fgClosed = morphologicalClosedInteriorMask(
        inkMap: inkMap,
        size: targetSize,
        threshold: closedThreshold,
        dilateRadius: 10,
        erodeRadius: 8
    )

    let visionCoverage = fgVision.reduce(0.0, +) / Double(fgVision.count)
    var fgRaw = [Double](repeating: 0.0, count: targetSize * targetSize)
    if isScenic01 && visionCoverage > 0.15 {
        for i in 0..<fgRaw.count {
            fgRaw[i] = max(fgVision[i], fgClosed[i])
        }
    } else {
        for i in 0..<fgRaw.count {
            fgRaw[i] = max(fgVision[i], fgClosed[i])
        }
    }

    let core = gaussianApproxBlur(fgRaw, size: targetSize, radius: 9)
    let halo = gaussianApproxBlur(fgRaw, size: targetSize, radius: 42)
    var darkAlphaMap = [Double](repeating: 0.0, count: targetSize * targetSize)
    var darkMaskPixels = [UInt8](repeating: 0, count: targetSize * targetSize * bytesPerPixel)

    for i in 0..<darkAlphaMap.count {
        let aura = min(1.0, max(core[i], halo[i] * 0.58))
        let darkAlpha = max(0.0, min(1.0, aura - inkMap[i] * 0.94)) * edgeMasks[i]
        darkAlphaMap[i] = darkAlpha
        let aByte = UInt8(max(0, min(255, Int((darkAlpha * 255.0).rounded()))))
        let idx = i * 4
        darkMaskPixels[idx] = 0
        darkMaskPixels[idx + 1] = 0
        darkMaskPixels[idx + 2] = 0
        darkMaskPixels[idx + 3] = aByte
    }

    guard let darkMaskCtx = CGContext(
        data: &darkMaskPixels, width: targetSize, height: targetSize, bitsPerComponent: 8,
        bytesPerRow: bytesPerRow, space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let darkMaskImg = darkMaskCtx.makeImage() else {
        exit(1)
    }

    try writePNG(bwImg, to: blackDir.appendingPathComponent("sketch-\(spec.id).png"))
    try writePNG(maskImg, to: webSketchDir.appendingPathComponent("mask-\(spec.id).png"))
    try writePNG(maskImg, to: mobileSketchDir.appendingPathComponent("mask-\(spec.id).png"))
    try writePNG(darkMaskImg, to: webSketchDir.appendingPathComponent("mask-dark-\(spec.id).png"))
    try writePNG(darkMaskImg, to: mobileSketchDir.appendingPathComponent("mask-dark-\(spec.id).png"))

    let darkCoverage = darkAlphaMap.reduce(0.0, +) / Double(darkAlphaMap.count)
    let paddedId = spec.id.padding(toLength: 22, withPad: " ", startingAt: 0)
    print("Processed \(paddedId) | vision=\(String(format: "%.1f", visionCoverage * 100.0))% | darkGlow=\(String(format: "%.1f", darkCoverage * 100.0))%")

    processed.append(ProcessedSketch(spec: spec, blackOnWhite: bwImg, inkMap: inkMap, darkAlphaMap: darkAlphaMap))
}

func renderTintedCGImage(alphaMap: [Double], inkHex: String) -> CGImage? {
    let (ir, ig, ib) = parseHexRGB(inkHex)
    var out = [UInt8](repeating: 0, count: targetSize * targetSize * bytesPerPixel)
    for i in 0..<(targetSize * targetSize) {
        let a = alphaMap[i]
        let idx = i * 4
        out[idx] = UInt8((Double(ir) * a).rounded())
        out[idx + 1] = UInt8((Double(ig) * a).rounded())
        out[idx + 2] = UInt8((Double(ib) * a).rounded())
        out[idx + 3] = UInt8(max(0, min(255, Int((a * 255.0).rounded()))))
    }
    guard let ctx = CGContext(
        data: &out, width: targetSize, height: targetSize, bitsPerComponent: 8,
        bytesPerRow: bytesPerRow, space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    return ctx.makeImage()
}

func buildGrid(title: String, cols: Int, rows: Int, count: Int, outURL: URL, drawCell: (Int, NSRect) -> Void) throws {
    let cardW = 360
    let cardH = 380
    let gap = 20
    let pad = 26
    let headerH = 54
    let sheetW = pad * 2 + cols * cardW + (cols - 1) * gap
    let sheetH = pad * 2 + headerH + rows * cardH + (rows - 1) * gap

    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: sheetW, pixelsHigh: sheetH,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)!
    NSColor(srgbRed: 0.95, green: 0.94, blue: 0.92, alpha: 1.0).setFill()
    NSRect(x: 0, y: 0, width: sheetW, height: sheetH).fill()

    let titleAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: 22, weight: .bold),
        .foregroundColor: NSColor(srgbRed: 0.14, green: 0.13, blue: 0.12, alpha: 1.0),
    ]
    title.draw(at: NSPoint(x: pad, y: sheetH - pad - 34), withAttributes: titleAttrs)

    for i in 0..<count {
        let col = i % cols
        let row = i / cols
        let x = pad + col * (cardW + gap)
        let y = sheetH - pad - headerH - (row + 1) * cardH - row * gap
        drawCell(i, NSRect(x: x, y: y, width: cardW, height: cardH))
    }
    NSGraphicsContext.restoreGraphicsState()
    if let cg = rep.cgImage {
        try writePNG(cg, to: outURL)
    }
}

try buildGrid(
    title: "bhaJami — All \(processed.count) Black Graphite Pencil Sketches",
    cols: 5,
    rows: 3,
    count: processed.count,
    outURL: artifactDir.appendingPathComponent("sai-sketches-black-gallery.png")
) { idx, rect in
    let item = processed[idx]
    let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
    NSColor.white.setFill()
    path.fill()
    NSGraphicsContext.saveGraphicsState()
    path.addClip()
    let imgRect = NSRect(x: rect.minX + 16, y: rect.minY + 44, width: rect.width - 32, height: rect.width - 32)
    let nsImg = NSImage(cgImage: item.blackOnWhite, size: NSSize(width: targetSize, height: targetSize))
    nsImg.draw(in: imgRect)

    NSColor(srgbRed: 0.96, green: 0.96, blue: 0.96, alpha: 1.0).setFill()
    NSRect(x: rect.minX, y: rect.minY, width: rect.width, height: 40).fill()
    item.spec.label.draw(
        at: NSPoint(x: rect.minX + 14, y: rect.minY + 12),
        withAttributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.black]
    )
    NSGraphicsContext.restoreGraphicsState()
    NSColor(white: 0.80, alpha: 1.0).setStroke()
    path.lineWidth = 1.2
    path.stroke()
}

try buildGrid(
    title: "bhaJami — All \(processed.count) Sketches × Theme Colors (Chiaroscuro Dark + Light)",
    cols: 5,
    rows: 3,
    count: processed.count,
    outURL: artifactDir.appendingPathComponent("sai-sketches-themed-showcase.png")
) { idx, rect in
    let item = processed[idx]
    let th = showcaseThemes[idx % showcaseThemes.count]
    let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
    nsColor(th.bgHex).setFill()
    path.fill()
    NSGraphicsContext.saveGraphicsState()
    path.addClip()
    let alphaMap = th.isDark ? item.darkAlphaMap : item.inkMap
    if let tinted = renderTintedCGImage(alphaMap: alphaMap, inkHex: th.inkHex) {
        let imgRect = NSRect(x: rect.minX + 14, y: rect.minY + 50, width: rect.width - 28, height: rect.width - 28)
        let nsImg = NSImage(cgImage: tinted, size: NSSize(width: targetSize, height: targetSize))
        let drawFraction = th.isDark ? min(0.38, th.opacity * 2.2) : min(0.36, th.opacity * 2.2)
        nsImg.draw(in: imgRect, from: .zero, operation: .sourceOver, fraction: drawFraction)
    }
    let sampleCardRect = NSRect(x: rect.minX + 22, y: rect.minY + 60, width: rect.width - 44, height: 78)
    let sampleCardPath = NSBezierPath(roundedRect: sampleCardRect, xRadius: 12, yRadius: 12)
    nsColor(th.surfaceHex, alpha: 0.82).setFill()
    sampleCardPath.fill()
    nsColor(th.inkHex, alpha: 0.35).setStroke()
    sampleCardPath.lineWidth = 1.0
    sampleCardPath.stroke()
    "Sample Bhajan Card (82% surface)".draw(
        at: NSPoint(x: sampleCardRect.minX + 12, y: sampleCardRect.midY + 6),
        withAttributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: .bold), .foregroundColor: nsColor(th.inkHex)]
    )
    (th.isDark ? "Positive chiaroscuro (non-negative)" : "Shows soft translucent sketch behind").draw(
        at: NSPoint(x: sampleCardRect.minX + 12, y: sampleCardRect.midY - 16),
        withAttributes: [.font: NSFont.systemFont(ofSize: 10.5), .foregroundColor: nsColor(th.inkHex, alpha: 0.85)]
    )

    nsColor(th.surfaceHex, alpha: 0.94).setFill()
    NSRect(x: rect.minX, y: rect.minY, width: rect.width, height: 46).fill()
    "\(item.spec.label) · \(th.name)".draw(
        at: NSPoint(x: rect.minX + 12, y: rect.minY + 23),
        withAttributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: .bold), .foregroundColor: nsColor(th.inkHex)]
    )
    "ink \(th.inkHex) · opacity \(String(format: "%.2f", th.opacity))".draw(
        at: NSPoint(x: rect.minX + 12, y: rect.minY + 7),
        withAttributes: [.font: NSFont.monospacedSystemFont(ofSize: 10, weight: .regular), .foregroundColor: nsColor(th.inkHex, alpha: 0.85)]
    )
    NSGraphicsContext.restoreGraphicsState()
    nsColor(th.inkHex, alpha: 0.28).setStroke()
    path.lineWidth = 1.4
    path.stroke()
}

try buildGrid(
    title: "bhaJami — All \(processed.count) Positive Chiaroscuro Dark Sketches",
    cols: 5,
    rows: 3,
    count: processed.count,
    outURL: artifactDir.appendingPathComponent("sai-sketches-dark-gallery.png")
) { idx, rect in
    let item = processed[idx]
    let th = darkGalleryThemes[idx % darkGalleryThemes.count]
    let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
    nsColor(th.bgHex).setFill()
    path.fill()
    NSGraphicsContext.saveGraphicsState()
    path.addClip()
    if let tinted = renderTintedCGImage(alphaMap: item.darkAlphaMap, inkHex: th.inkHex) {
        let imgRect = NSRect(x: rect.minX + 14, y: rect.minY + 50, width: rect.width - 28, height: rect.width - 28)
        let nsImg = NSImage(cgImage: tinted, size: NSSize(width: targetSize, height: targetSize))
        nsImg.draw(in: imgRect, from: .zero, operation: .sourceOver, fraction: 0.34)
    }
    let sampleCardRect = NSRect(x: rect.minX + 22, y: rect.minY + 60, width: rect.width - 44, height: 76)
    let sampleCardPath = NSBezierPath(roundedRect: sampleCardRect, xRadius: 12, yRadius: 12)
    nsColor(th.surfaceHex, alpha: 0.82).setFill()
    sampleCardPath.fill()
    nsColor(th.inkHex, alpha: 0.35).setStroke()
    sampleCardPath.lineWidth = 1.0
    sampleCardPath.stroke()
    "Positive Chiaroscuro · \(th.name)".draw(
        at: NSPoint(x: sampleCardRect.minX + 12, y: sampleCardRect.midY + 6),
        withAttributes: [.font: NSFont.systemFont(ofSize: 11, weight: .bold), .foregroundColor: nsColor(th.inkHex)]
    )
    "Natural lit face & crown halo (82% card)".draw(
        at: NSPoint(x: sampleCardRect.minX + 12, y: sampleCardRect.midY - 15),
        withAttributes: [.font: NSFont.systemFont(ofSize: 10), .foregroundColor: nsColor(th.inkHex, alpha: 0.85)]
    )

    nsColor(th.surfaceHex, alpha: 0.94).setFill()
    NSRect(x: rect.minX, y: rect.minY, width: rect.width, height: 46).fill()
    "\(item.spec.label) · \(th.name)".draw(
        at: NSPoint(x: rect.minX + 12, y: rect.minY + 23),
        withAttributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: .bold), .foregroundColor: nsColor(th.inkHex)]
    )
    "mask-dark-\(item.spec.id).png · opacity \(String(format: "%.2f", th.opacity))".draw(
        at: NSPoint(x: rect.minX + 12, y: rect.minY + 7),
        withAttributes: [.font: NSFont.monospacedSystemFont(ofSize: 9.5, weight: .regular), .foregroundColor: nsColor(th.inkHex, alpha: 0.85)]
    )
    NSGraphicsContext.restoreGraphicsState()
    nsColor(th.inkHex, alpha: 0.28).setStroke()
    path.lineWidth = 1.4
    path.stroke()
}

let newLightThemes = [
    showcaseThemes[0], // Prashanthi Dawn
    showcaseThemes[2], // Values Dawn
    showcaseThemes[4], // Dawn & Warmth
    showcaseThemes[6], // Heritage & Rev
    showcaseThemes[7], // Olive Faithful
]
let newDarkThemes = [
    darkGalleryThemes[0], // Prashanthi Dusk
    darkGalleryThemes[1], // Values Dusk
    darkGalleryThemes[2], // Evening Sanct
    darkGalleryThemes[3], // Aethereal Lav
    darkGalleryThemes[0], // Prashanthi Dusk
]

try buildGrid(
    title: "bhaJami — 5 New Sketches (10–14): Light Masks (Top) vs Chiaroscuro Dark Masks (Bottom)",
    cols: 5,
    rows: 2,
    count: 10,
    outURL: artifactDir.appendingPathComponent("sai-sketches-new5-preview.png")
) { idx, rect in
    let col = idx % 5
    let isDarkRow = idx >= 5
    let item = processed[9 + col]
    let th = isDarkRow ? newDarkThemes[col] : newLightThemes[col]
    let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
    nsColor(th.bgHex).setFill()
    path.fill()
    NSGraphicsContext.saveGraphicsState()
    path.addClip()
    let alphaMap = isDarkRow ? item.darkAlphaMap : item.inkMap
    if let tinted = renderTintedCGImage(alphaMap: alphaMap, inkHex: th.inkHex) {
        let imgRect = NSRect(x: rect.minX + 14, y: rect.minY + 50, width: rect.width - 28, height: rect.width - 28)
        let nsImg = NSImage(cgImage: tinted, size: NSSize(width: targetSize, height: targetSize))
        nsImg.draw(in: imgRect, from: .zero, operation: .sourceOver, fraction: isDarkRow ? 0.36 : 0.34)
    }
    let sampleCardRect = NSRect(x: rect.minX + 22, y: rect.minY + 60, width: rect.width - 44, height: 76)
    let sampleCardPath = NSBezierPath(roundedRect: sampleCardRect, xRadius: 12, yRadius: 12)
    nsColor(th.surfaceHex, alpha: 0.82).setFill()
    sampleCardPath.fill()
    nsColor(th.inkHex, alpha: 0.35).setStroke()
    sampleCardPath.lineWidth = 1.0
    sampleCardPath.stroke()
    "Sample Bhajan Card (82% surface)".draw(
        at: NSPoint(x: sampleCardRect.minX + 12, y: sampleCardRect.midY + 6),
        withAttributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: .bold), .foregroundColor: nsColor(th.inkHex)]
    )
    (isDarkRow ? "Positive chiaroscuro dark mode" : "Crisp graphite mask light mode").draw(
        at: NSPoint(x: sampleCardRect.minX + 12, y: sampleCardRect.midY - 15),
        withAttributes: [.font: NSFont.systemFont(ofSize: 10), .foregroundColor: nsColor(th.inkHex, alpha: 0.85)]
    )

    nsColor(th.surfaceHex, alpha: 0.94).setFill()
    NSRect(x: rect.minX, y: rect.minY, width: rect.width, height: 46).fill()
    "\(item.spec.label) · \(th.name)".draw(
        at: NSPoint(x: rect.minX + 12, y: rect.minY + 23),
        withAttributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: .bold), .foregroundColor: nsColor(th.inkHex)]
    )
    "\(isDarkRow ? "mask-dark" : "mask")-\(item.spec.id).png".draw(
        at: NSPoint(x: rect.minX + 12, y: rect.minY + 7),
        withAttributes: [.font: NSFont.monospacedSystemFont(ofSize: 9.5, weight: .regular), .foregroundColor: nsColor(th.inkHex, alpha: 0.85)]
    )
    NSGraphicsContext.restoreGraphicsState()
    nsColor(th.inkHex, alpha: 0.28).setStroke()
    path.lineWidth = 1.4
    path.stroke()
}

print("Generated \(processed.count) black sketches, \(processed.count * 2) Web/Mobile light+dark masks, and 4 contact sheet previews.")
