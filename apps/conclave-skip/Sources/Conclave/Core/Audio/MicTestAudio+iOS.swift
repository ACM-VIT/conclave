#if os(iOS) && !SKIP
import AVFoundation
import Foundation

@MainActor
final class IOSMicTestAudio {
    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var files: [URL] = []
    private var failed = false

    var hasPermission: Bool { AVAudioSession.sharedInstance().recordPermission == .granted }

    var status: MicTestAudioStatus {
        if failed { return .failed }
        if let recorder { return recorder.isRecording ? .recording : .recorded }
        if let player { return player.isPlaying ? .playing : .idle }
        return .idle
    }

    var level: Double {
        guard let recorder, recorder.isRecording else { return 0 }
        recorder.updateMeters()
        return min(1, pow(10, Double(recorder.averagePower(forChannel: 0)) / 20))
    }

    func record(noiseSuppression _: Bool) {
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
#endif
