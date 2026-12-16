import AVFoundation
import ExpoModulesCore

// The native half of dictation through a paired computer
// (mobile/src/features/dictation/voiceRecorder.ts). It records the microphone
// straight into the one format that a BuildDog transcribes: a WAV file of
// 16 kHz, mono, 16-bit PCM. AVAudioRecorder converts from the microphone's own
// rate as it writes, so nothing is converted afterwards.
//
//   start()   asks nothing (the app asks for the microphone first), and
//             begins a recording in the app's temporary folder
//   level()   the voice's loudness now, in dBFS (-160 is silence)
//   stop()    ends the recording and answers its file
//   cancel()  ends it and deletes the file
//
// One recording at a time. A start while one runs throws the old one away.
public class VoiceRecorderModule: Module {
  private var recorder: AVAudioRecorder?

  public func definition() -> ModuleDefinition {
    Name("SprintEngineVoiceRecorder")

    AsyncFunction("start") { () -> String in
      self.discard()
      let session = AVAudioSession.sharedInstance()
      // `.allowBluetooth` keeps its old name so that Xcode 16 builds it too;
      // Xcode 26 calls it `.allowBluetoothHFP`.
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
      try session.setActive(true)
      let url = FileManager.default.temporaryDirectory
        .appendingPathComponent("dictation-\(UUID().uuidString).wav")
      let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM,
        AVSampleRateKey: 16_000,
        AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false,
      ]
      let next = try AVAudioRecorder(url: url, settings: settings)
      next.isMeteringEnabled = true
      guard next.prepareToRecord(), next.record() else {
        next.deleteRecording()
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        throw MicrophoneDidNotStartException()
      }
      self.recorder = next
      return url.absoluteString
    }.runOnQueue(.main)

    Function("level") { () -> Double in
      guard let recorder = self.recorder, recorder.isRecording else { return -160 }
      recorder.updateMeters()
      return Double(recorder.averagePower(forChannel: 0))
    }

    AsyncFunction("stop") { () -> String? in
      guard let recorder = self.recorder else { return nil }
      self.recorder = nil
      recorder.stop()
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      return recorder.url.absoluteString
    }.runOnQueue(.main)

    AsyncFunction("cancel") {
      self.discard()
    }.runOnQueue(.main)

    OnDestroy {
      self.discard()
    }
  }

  private func discard() {
    guard let recorder = recorder else { return }
    self.recorder = nil
    recorder.stop()
    recorder.deleteRecording()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

// The app reads the code, not the words: it says the microphone is in use in
// its own words (src/shared/copy/en.ts).
final class MicrophoneDidNotStartException: Exception, @unchecked Sendable {
  override var reason: String {
    "The microphone did not start"
  }
}
