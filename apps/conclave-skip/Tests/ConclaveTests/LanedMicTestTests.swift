#if !SKIP
import Foundation
import Testing
@testable import Conclave

private final class FakeMicTestDevice: MicTestDevice, @unchecked Sendable {
    var hasPermission = true
    var next = MicTestSample()
    private(set) var calls: [String] = []

    func record() { calls.append("record") }
    func play() { calls.append("play") }
    func stop() { calls.append("stop") }
    func sample() -> MicTestSample { next }
}

@MainActor
struct LanedMicTestTests {
    @Test func theMicTestWorksInOrderAndAnOldSampleIsDropped() {
        let device = FakeMicTestDevice()
        let mailbox = AudioMailbox()
        let test = LanedMicTest(device: device, lane: .manual(mailbox))
        test.record(noiseSuppression: false)
        #expect(test.status == .recording)
        #expect(device.calls.isEmpty)
        device.next = MicTestSample(status: .recording, level: 0.4)
        #expect(mailbox.runUntilQuiet())
        #expect(test.level == 0.4)

        _ = test.status
        test.stop()
        #expect(mailbox.runUntilQuiet())
        #expect(test.status == .idle)
        #expect(test.level == 0)
        #expect(device.calls == ["record", "stop"])
    }

    @Test func aFinishedRecordingIsPlayedAndThenIdle() {
        let device = FakeMicTestDevice()
        let mailbox = AudioMailbox()
        let test = LanedMicTest(device: device, lane: .manual(mailbox))
        test.record(noiseSuppression: true)
        device.next = MicTestSample(status: .recorded)
        _ = test.status
        #expect(mailbox.runUntilQuiet())
        #expect(test.status == .recorded)
        test.play()
        #expect(test.status == .playing)
        device.next = MicTestSample(status: .idle)
        #expect(mailbox.runUntilQuiet())
        #expect(test.status == .idle)
        #expect(device.calls == ["record", "play"])
    }

    @Test func aFailedRecordingIsReported() {
        let device = FakeMicTestDevice()
        let mailbox = AudioMailbox()
        let test = LanedMicTest(device: device, lane: .manual(mailbox))
        test.record(noiseSuppression: false)
        device.next = MicTestSample(status: .failed)
        _ = test.status
        #expect(mailbox.runUntilQuiet())
        #expect(test.status == .failed)
    }
}
#endif
