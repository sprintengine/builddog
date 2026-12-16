package ai.sprintengine.voicerecorder

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile
import java.util.UUID
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

// The native half of dictation through a paired computer
// (mobile/src/features/dictation/voiceRecorder.ts). It records the microphone
// straight into the one format that a BuildDog transcribes: a WAV file of
// 16 kHz, mono, 16-bit PCM. AudioRecord gives those samples as they are, and
// every Android phone records voice at 16 kHz, so nothing is converted
// afterwards.
//
//   start()   asks nothing (the app asks for RECORD_AUDIO first), and begins
//             a recording in the app's cache folder
//   level()   the voice's loudness now, in dBFS (-160 is silence)
//   stop()    ends the recording, writes the WAV header's sizes and answers
//             its file
//   cancel()  ends it and deletes the file
//
// One recording at a time. A start while one runs throws the old one away.
class VoiceRecorderModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private var recording: Recording? = null

  override fun definition() = ModuleDefinition {
    Name("SprintEngineVoiceRecorder")

    AsyncFunction("start") {
      recording?.cancel()
      recording = null
      val file = File(context.cacheDir, "dictation-${UUID.randomUUID()}.wav")
      val next = Recording(file)
      next.start()
      recording = next
      Uri.fromFile(file).toString()
    }

    Function("level") {
      recording?.levelDb ?: SILENCE_DB
    }

    AsyncFunction("stop") {
      val current = recording ?: return@AsyncFunction null
      recording = null
      current.finish()
      Uri.fromFile(current.file).toString()
    }

    AsyncFunction("cancel") {
      recording?.cancel()
      recording = null
    }

    OnDestroy {
      recording?.cancel()
      recording = null
    }
  }
}

private const val SAMPLE_RATE = 16_000
private const val CHANNEL = AudioFormat.CHANNEL_IN_MONO
private const val ENCODING = AudioFormat.ENCODING_PCM_16BIT
private const val HEADER_BYTES = 44
private const val SILENCE_DB = -160.0

/** One recording: a thread that reads the microphone and appends its samples to the file. */
private class Recording(val file: File) {
  @Volatile var levelDb: Double = SILENCE_DB
    private set

  @Volatile private var running = false
  private var audio: AudioRecord? = null
  private var pump: Thread? = null

  // The app asks for RECORD_AUDIO before it starts a recording; without it
  // AudioRecord does not initialise, and that is reported below.
  @SuppressLint("MissingPermission")
  fun start() {
    val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL, ENCODING)
    if (minimum <= 0) throw MicrophoneDidNotStartException()
    // A tenth of a second at a time, so the level moves as the voice does.
    val pieceBytes = max(minimum, SAMPLE_RATE / 10 * 2)
    val next = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, CHANNEL, ENCODING, pieceBytes * 4)
    if (next.state != AudioRecord.STATE_INITIALIZED) {
      next.release()
      throw MicrophoneDidNotStartException()
    }
    val out = RandomAccessFile(file, "rw")
    out.setLength(0)
    out.write(wavHeader(0))
    try {
      next.startRecording()
    } catch (error: IllegalStateException) {
      next.release()
      out.close()
      file.delete()
      throw MicrophoneDidNotStartException()
    }
    if (next.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
      next.release()
      out.close()
      file.delete()
      throw MicrophoneDidNotStartException()
    }
    audio = next
    running = true
    pump = Thread({ record(next, out, pieceBytes) }, "dictation-recorder").also { it.start() }
  }

  private fun record(source: AudioRecord, out: RandomAccessFile, pieceBytes: Int) {
    val samples = ShortArray(pieceBytes / 2)
    val bytes = ByteArray(samples.size * 2)
    var dataBytes = 0L
    try {
      while (running) {
        val read = source.read(samples, 0, samples.size)
        if (read < 0) break
        if (read == 0) continue
        var sum = 0.0
        for (index in 0 until read) {
          val sample = samples[index].toInt()
          sum += sample.toDouble() * sample
          bytes[index * 2] = (sample and 0xff).toByte()
          bytes[index * 2 + 1] = ((sample shr 8) and 0xff).toByte()
        }
        val rms = sqrt(sum / read) / 32768.0
        levelDb = if (rms > 0) max(20 * log10(rms), SILENCE_DB) else SILENCE_DB
        out.write(bytes, 0, read * 2)
        dataBytes += read * 2
      }
    } finally {
      // The sizes in the header are written once the samples are all in.
      out.seek(0)
      out.write(wavHeader(dataBytes))
      out.close()
    }
  }

  /** Stop reading, wait for the file to be finished, and let go of the microphone. */
  fun finish() {
    running = false
    try {
      audio?.stop()
    } catch (_: IllegalStateException) {
      // It had already stopped.
    }
    pump?.join(2_000)
    audio?.release()
    audio = null
    pump = null
    levelDb = SILENCE_DB
  }

  fun cancel() {
    finish()
    file.delete()
  }
}

/** The 44-byte header of a WAV file of 16 kHz, mono, 16-bit PCM that holds `dataBytes` of samples. */
private fun wavHeader(dataBytes: Long): ByteArray {
  val header = ByteArray(HEADER_BYTES)
  fun ascii(offset: Int, value: String) {
    for (index in value.indices) header[offset + index] = value[index].code.toByte()
  }
  fun int32(offset: Int, value: Long) {
    for (index in 0 until 4) header[offset + index] = ((value shr (8 * index)) and 0xff).toByte()
  }
  fun int16(offset: Int, value: Int) {
    header[offset] = (value and 0xff).toByte()
    header[offset + 1] = ((value shr 8) and 0xff).toByte()
  }
  ascii(0, "RIFF")
  int32(4, 36 + dataBytes)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  int32(16, 16)
  int16(20, 1)
  int16(22, 1)
  int32(24, SAMPLE_RATE.toLong())
  int32(28, SAMPLE_RATE * 2L)
  int16(32, 2)
  int16(34, 16)
  ascii(36, "data")
  int32(40, dataBytes)
  return header
}

// The app reads the code, not the words: it says the microphone is in use in
// its own words (src/shared/copy/en.ts).
private class MicrophoneDidNotStartException :
  CodedException("ERR_MICROPHONE_DID_NOT_START", "The microphone did not start", null)
