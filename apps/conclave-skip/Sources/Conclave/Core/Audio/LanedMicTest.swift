#if !SKIP
import Foundation

struct MicTestSample: Equatable, Sendable {
    var status = MicTestAudioStatus.idle
    var level = 0.0
}

protocol MicTestDevice: Sendable {
    var hasPermission: Bool { get }
    func record()
    func play()
    func stop()
    func sample() -> MicTestSample
}

@MainActor
final class LanedMicTest {
    private let device: any MicTestDevice
    private let lane: CallAudioLane
    private var latest = MicTestSample()
    private var request = 0
    private var isSampling = false

    init(device: any MicTestDevice, lane: CallAudioLane) {
        self.device = device
        self.lane = lane
    }

    var hasPermission: Bool { device.hasPermission }

    var level: Double { latest.level }

    var status: MicTestAudioStatus {
        takeSample()
        return latest.status
    }

    func record(noiseSuppression _: Bool) {
        begin(.recording) { $0.record() }
    }

    func play() {
        begin(.playing) { $0.play() }
    }

    func stop() {
        begin(.idle) { $0.stop() }
    }

    private func begin(_ status: MicTestAudioStatus, _ work: @escaping @Sendable (any MicTestDevice) -> Void) {
        request += 1
        latest = MicTestSample(status: status)
        lane.submit { [device] in work(device) }
    }

    private func takeSample() {
        guard !isSampling, latest.status == .recording || latest.status == .playing else { return }
        isSampling = true
        let request = request
        lane.submit { [weak self, device, lane] in
            let sample = device.sample()
            lane.deliver { [weak self] in
                guard let self else { return }
                self.isSampling = false
                if request == self.request { self.latest = sample }
            }
        }
    }
}
#endif
