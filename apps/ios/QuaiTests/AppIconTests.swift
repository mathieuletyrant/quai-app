import Testing
import UIKit
@testable import Quai

/// The icon as Xcode draws it into the app, flat: the App Store shows that drawing, when the Home Screen draws its own.
@MainActor
struct AppIconTests {
    /// That flat drawing fills a layer's path and drops its stroke: a ring drawn with a stroke comes out as a disc.
    @Test func theRingIsOpenInItsMiddle() throws {
        let icon = try Pixels(#require(UIImage(named: "AppIcon60x60")))
        // On the ring itself (its left side), then in its middle, as parts of the icon's width.
        #expect(icon.isColored(x: 0.244, y: 0.5))
        #expect(!icon.isColored(x: 0.5, y: 0.5))
    }
}

/// An image's pixels, read at parts of its width and height.
private struct Pixels {
    private let side = 120
    private var bytes: [UInt8]

    init(_ image: UIImage) throws {
        bytes = [UInt8](repeating: 0, count: side * side * 4)
        let drawn = try #require(image.cgImage)
        let side = side
        try bytes.withUnsafeMutableBytes { buffer in
            let context = try #require(CGContext(
                data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ))
            context.draw(drawn, in: CGRect(x: 0, y: 0, width: side, height: side))
        }
    }

    /// Whether the pixel has a color, when the icon's background is a gray.
    func isColored(x: Double, y: Double) -> Bool {
        let start = (Int(y * Double(side)) * side + Int(x * Double(side))) * 4
        let rgb = bytes[start ..< start + 3]
        return Int(rgb.max() ?? 0) - Int(rgb.min() ?? 0) > 60
    }
}
