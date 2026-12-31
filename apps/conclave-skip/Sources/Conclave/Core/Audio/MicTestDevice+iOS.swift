#if os(iOS) && !SKIP
import AVFoundation
import Foundation

final class IOSMicTestDevice: MicTestDevice, @unchecked Sendable {
    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var files: [URL] = []
    private var failed = false

    var hasPermission: Bool { AVAudioApplication.shared.recordPermission == .granted }

    func sample() -> MicTestSample {
        if failed { return MicTestSample(status: .failed) }
        if let recorder {
            guard recorder.isRecording else { return MicTestSample(status: .recorded) }
            recorder.updateMeters()
            return MicTestSample(status: .recording, level: min(1, pow(10, Double(recorder.averagePower(forChannel: 0)) / 20)))
        }
        return MicTestSample(status: player?.isPlaying == true ? .playing : .idle)
    }

    func record() {
        stop()
        guard hasPermission else { failed = true; return }
        do {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("mic-test-\(UUID().uuidString).caf")
            files.append(url)
            let recorder = try AVAudioRecorder(url: url, settings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: AVAudioSession.sharedInstance().sampleRate,
                AVNumberOfChannelsKey: 1,
                AVLinearPCMBitDepthKey: 32,
                AVLinearPCMIsFloatKey: true,
                AVLinearPCMIsNonInterleaved: false,
            ])
            recorder.isMeteringEnabled = true
            self.recorder = recorder
            if !recorder.record(forDuration: 5) { failed = true }
        } catch {
            failed = true
        }
    }

    func play() {
        guard let recorder else { return }
        recorder.stop()
        self.recorder = nil
        do {
            let player = try AVAudioPlayer(contentsOf: recorder.url)
            player.volume = NativeRuntimeConfig.playbackVolume(1)
            self.player = player
            if !player.play() { failed = true }
        } catch {
            failed = true
        }
    }

    func stop() {
        recorder?.stop()
        recorder = nil
        player?.stop()
        player = nil
        failed = false
        for url in files { try? FileManager.default.removeItem(at: url) }
        files.removeAll()
    }
}

final class SpeakerTestTone: @unchecked Sendable {
    private var player: AVAudioPlayer?

    func play(_ data: Data) {
        player?.stop()
        guard let next = try? AVAudioPlayer(data: data) else { return }
        next.volume = NativeRuntimeConfig.playbackVolume(1.0)
        next.prepareToPlay()
        if next.play() { player = next }
    }
}
#endif
