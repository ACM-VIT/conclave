#if !SKIP && canImport(Accelerate)
import Accelerate
import CoreVideo

struct PlanarFrame {
    struct Plane {
        let data: UnsafePointer<UInt8>
        let stride: Int
    }

    let width: Int
    let height: Int
    let luma: Plane
    let blue: Plane
    let red: Plane

    private var chromaWidth: Int { (width + 1) / 2 }
    private var chromaHeight: Int { (height + 1) / 2 }

    func copy(into target: CVPixelBuffer) -> Bool {
        CVPixelBufferLockBaseAddress(target, [])
        defer { CVPixelBufferUnlockBaseAddress(target, []) }
        guard let lumaBase = CVPixelBufferGetBaseAddressOfPlane(target, 0),
              let chromaBase = CVPixelBufferGetBaseAddressOfPlane(target, 1) else { return false }
        let lumaStride = CVPixelBufferGetBytesPerRowOfPlane(target, 0)
        for row in 0..<height {
            memcpy(lumaBase + row * lumaStride, luma.data + row * luma.stride, width)
        }
        let chroma = [blue, red].map { plane in
            vImage_Buffer(data: UnsafeMutableRawPointer(mutating: plane.data), height: vImagePixelCount(chromaHeight),
                          width: vImagePixelCount(chromaWidth), rowBytes: plane.stride)
        }
        let status = chroma.withUnsafeBufferPointer { planes in
            var from: [UnsafePointer<vImage_Buffer>?] = planes.indices.map { index in planes.baseAddress.map { $0 + index } }
            var to: [UnsafeMutableRawPointer?] = [chromaBase, chromaBase + 1]
            return vImageConvert_PlanarToChunky8(&from, &to, 2, 2, vImagePixelCount(chromaWidth), vImagePixelCount(chromaHeight),
                                                 CVPixelBufferGetBytesPerRowOfPlane(target, 1), vImage_Flags(kvImageDoNotTile))
        }
        return status == kvImageNoError
    }
}
#endif
