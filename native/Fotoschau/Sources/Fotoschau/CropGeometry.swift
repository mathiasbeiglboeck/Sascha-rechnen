import CoreGraphics
import Foundation

/// Geometry of a rotated photo and an axis-parallel crop rectangle.
///
/// Coordinates are full-resolution pixels, origin in the image centre, y up.
/// The image (size `imageSize`) is rotated counter-clockwise by `radians`;
/// a crop rectangle is valid when all four corners lie inside the rotated image.
struct CropGeometry {
    var imageSize: CGSize
    var radians: CGFloat

    /// Point in output space → point in (unrotated) image space.
    private func toImage(_ p: CGPoint) -> CGPoint {
        let c = cos(radians), s = sin(radians)
        return CGPoint(x: p.x * c + p.y * s, y: -p.x * s + p.y * c)
    }

    func contains(_ p: CGPoint) -> Bool {
        let q = toImage(p)
        let tolerance: CGFloat = 0.01
        return abs(q.x) <= imageSize.width / 2 + tolerance && abs(q.y) <= imageSize.height / 2 + tolerance
    }

    func contains(_ r: CGRect) -> Bool {
        contains(CGPoint(x: r.minX, y: r.minY)) && contains(CGPoint(x: r.maxX, y: r.minY))
            && contains(CGPoint(x: r.minX, y: r.maxY)) && contains(CGPoint(x: r.maxX, y: r.maxY))
    }

    /// The whole (unrotated) image.
    var fullRect: CGRect {
        CGRect(x: -imageSize.width / 2, y: -imageSize.height / 2, width: imageSize.width, height: imageSize.height)
    }

    /// Largest rectangle with the given aspect ratio (width / height), centred at the origin.
    func largestCenteredRect(aspect: CGFloat) -> CGRect {
        let c = abs(cos(radians)), s = abs(sin(radians))
        // Corners (±a·t/2, ±t/2) rotated back: |x| ≤ t/2·(a·c + s) ≤ W/2, |y| ≤ t/2·(a·s + c) ≤ H/2.
        let t = min(imageSize.width / (aspect * c + s), imageSize.height / (aspect * s + c))
        return CGRect(x: -aspect * t / 2, y: -t / 2, width: aspect * t, height: t)
    }

    /// Shrinks `r` around its centre (keeping the aspect ratio) until it fits.
    /// If even the centre lies outside, it is first moved towards the image centre.
    func fitted(_ r: CGRect) -> CGRect {
        if contains(r) { return r }
        var center = CGPoint(x: r.midX, y: r.midY)
        if !contains(center) {
            var lo: CGFloat = 0, hi: CGFloat = 1
            for _ in 0..<40 {
                let mid = (lo + hi) / 2
                if contains(CGPoint(x: center.x * mid, y: center.y * mid)) { lo = mid } else { hi = mid }
            }
            center = CGPoint(x: center.x * lo, y: center.y * lo)
        }
        var lo: CGFloat = 0, hi: CGFloat = 1
        for _ in 0..<40 {
            let mid = (lo + hi) / 2
            if contains(Self.rect(center: center, width: r.width * mid, height: r.height * mid)) { lo = mid } else { hi = mid }
        }
        return Self.rect(center: center, width: r.width * lo, height: r.height * lo)
    }

    /// Moves the edges of a valid rectangle linearly towards `desired`, as far as it stays valid.
    func clamp(from valid: CGRect, to desired: CGRect) -> CGRect {
        if contains(desired) { return desired }
        var lo: CGFloat = 0, hi: CGFloat = 1
        for _ in 0..<32 {
            let mid = (lo + hi) / 2
            if contains(Self.lerp(valid, desired, mid)) { lo = mid } else { hi = mid }
        }
        return Self.lerp(valid, desired, lo)
    }

    static func rect(center: CGPoint, width: CGFloat, height: CGFloat) -> CGRect {
        CGRect(x: center.x - width / 2, y: center.y - height / 2, width: width, height: height)
    }

    static func lerp(_ a: CGRect, _ b: CGRect, _ t: CGFloat) -> CGRect {
        let minX = a.minX + (b.minX - a.minX) * t
        let minY = a.minY + (b.minY - a.minY) * t
        let maxX = a.maxX + (b.maxX - a.maxX) * t
        let maxY = a.maxY + (b.maxY - a.maxY) * t
        return CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
    }
}
