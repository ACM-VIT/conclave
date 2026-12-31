#if !SKIP && canImport(Accelerate)
import CoreVideo
import Testing
@testable import Conclave

struct PlanarFrameCopyTests {
    @Test(arguments: [(6, 4), (5, 3)])
    func everyByteLandsInItsPlaceAndPaddingIsLeftOut(width: Int, height: Int) throws {
        let padding: UInt8 = 0xEE
        func plane(_ width: Int, _ height: Int, padded: Int, from first: Int) -> [UInt8] {
            (0..<height).flatMap { row in
                (0..<(width + padded)).map { $0 < width ? UInt8(first + row * width + $0) : padding }
            }
        }
        let chromaWidth = (width + 1) / 2
        let chromaHeight = (height + 1) / 2
        let luma = plane(width, height, padded: 3, from: 0)
        let blue = plane(chromaWidth, chromaHeight, padded: 5, from: 100)
        let red = plane(chromaWidth, chromaHeight, padded: 2, from: 200)

        var created: CVPixelBuffer?
        CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                            [kCVPixelBufferBytesPerRowAlignmentKey as String: 64] as CFDictionary, &created)
        let target = try #require(created)
        let isCopied = luma.withUnsafeBufferPointer { y in
            blue.withUnsafeBufferPointer { u in
                red.withUnsafeBufferPointer { v in
                    PlanarFrame(width: width, height: height, luma: .init(data: y.baseAddress!, stride: width + 3),
                                blue: .init(data: u.baseAddress!, stride: chromaWidth + 5),
                                red: .init(data: v.baseAddress!, stride: chromaWidth + 2)).copy(into: target)
                }
            }
        }
        #expect(isCopied)

        CVPixelBufferLockBaseAddress(target, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(target, .readOnly) }
        func bytes(plane: Int, width: Int, height: Int) throws -> [Int] {
            let base = try #require(CVPixelBufferGetBaseAddressOfPlane(target, plane))
            let stride = CVPixelBufferGetBytesPerRowOfPlane(target, plane)
            return (0..<height).flatMap { row in
                (0..<width).map { Int(base.load(fromByteOffset: row * stride + $0, as: UInt8.self)) }
            }
        }
        #expect(try bytes(plane: 0, width: width, height: height) == Array(0..<(width * height)))
        #expect(try bytes(plane: 1, width: chromaWidth * 2, height: chromaHeight)
                == (0..<(chromaWidth * chromaHeight)).flatMap { [100 + $0, 200 + $0] })
    }
}
#endif
