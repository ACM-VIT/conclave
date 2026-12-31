#if os(iOS) && !SKIP
import Metal
import WebRTC

enum VideoShaderWarmup {
    private static let rendererNames = ["RTCMTLI420Renderer", "RTCMTLNV12Renderer", "RTCMTLRGBRenderer"]

    static func start() {
        DispatchQueue.global(qos: .userInitiated).async {
            guard let device = MTLCreateSystemDefaultDevice() else { return }
            for name in rendererNames {
                guard let source = shaderSource(name),
                      let library = try? device.makeLibrary(source: source, options: nil) else { continue }
                let pipeline = MTLRenderPipelineDescriptor()
                pipeline.vertexFunction = library.makeFunction(name: "vertexPassthrough")
                pipeline.fragmentFunction = library.makeFunction(name: "fragmentColorConversion")
                pipeline.colorAttachments[0].pixelFormat = .bgra8Unorm
                guard pipeline.vertexFunction != nil, pipeline.fragmentFunction != nil else { continue }
                _ = try? device.makeRenderPipelineState(descriptor: pipeline)
            }
        }
    }

    private static func shaderSource(_ rendererName: String) -> String? {
        let selector = NSSelectorFromString("shaderSource")
        guard let type = NSClassFromString(rendererName) as? NSObject.Type else { return nil }
        let renderer = type.init()
        guard renderer.responds(to: selector) else { return nil }
        return renderer.perform(selector)?.takeUnretainedValue() as? String
    }
}
#endif
