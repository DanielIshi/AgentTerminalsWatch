package com.spocky.agentterminals

import android.Manifest
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.k2fsa.sherpa.onnx.*
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Offline-STT via sherpa-onnx (Kroko-DE Zipformer).
 * Erkennt Deutsch ohne Netzwerkzugriff.
 * Modell liegt unter assets/de_zipformer/.
 */
@CapacitorPlugin(
    name = "OfflineStt",
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class OfflineSttPlugin : Plugin() {

    private var recognizer: OnlineRecognizer? = null
    private val recording = AtomicBoolean(false)
    private var recordThread: Thread? = null

    override fun load() {
        try {
            val config = OnlineRecognizerConfig(
                featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = "de_zipformer/encoder.onnx",
                        decoder = "de_zipformer/decoder.onnx",
                        joiner  = "de_zipformer/joiner.onnx"
                    ),
                    tokens    = "de_zipformer/tokens.txt",
                    numThreads = 2,
                    provider  = "cpu"
                ),
                enableEndpoint = true,
                decodingMethod = "greedy_search"
            )
            recognizer = OnlineRecognizer(assetManager = context.assets, config = config)
        } catch (e: Exception) {
            // Model load failure — plugin available() returns false
        }
    }

    @PluginMethod
    fun available(call: PluginCall) {
        val r = JSObject()
        r.put("available", recognizer != null)
        call.resolve(r)
    }

    @PluginMethod
    fun startListening(call: PluginCall) {
        if (recognizer == null) { call.reject("STT not ready"); return }
        if (recording.get()) { call.reject("already recording"); return }

        if (getPermissionState("microphone") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "onMicPermission")
            return
        }
        doStartListening(call)
    }

    @PermissionCallback
    private fun onMicPermission(call: PluginCall) {
        if (getPermissionState("microphone") == com.getcapacitor.PermissionState.GRANTED) {
            doStartListening(call)
        } else {
            call.reject("microphone permission denied")
        }
    }

    private fun doStartListening(call: PluginCall) {
        val rec = recognizer ?: run { call.reject("STT not ready"); return }
        val stream = rec.createStream()

        val sampleRate = 16000
        val bufSize = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(4096)

        val audioRecord = try {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufSize
            )
        } catch (e: Exception) {
            call.reject("AudioRecord error: ${e.message}")
            return
        }

        recording.set(true)
        call.setKeepAlive(true)
        audioRecord.startRecording()

        recordThread = Thread {
            val buf = ShortArray(bufSize / 2)
            try {
                while (recording.get()) {
                    val n = audioRecord.read(buf, 0, buf.size)
                    if (n <= 0) continue
                    val samples = FloatArray(n) { buf[it] / 32768f }
                    stream.acceptWaveform(samples, sampleRate = sampleRate)
                    while (rec.isReady(stream)) {
                        rec.decode(stream)
                    }
                    val result = rec.getResult(stream)
                    if (result.text.isNotEmpty()) {
                        val r = JSObject()
                        r.put("transcript", result.text)
                        r.put("final", false)
                        call.resolve(r)
                    }
                    if (rec.isEndpoint(stream)) {
                        val finalResult = rec.getResult(stream)
                        rec.reset(stream)
                        if (finalResult.text.isNotEmpty()) {
                            val r = JSObject()
                            r.put("transcript", finalResult.text)
                            r.put("final", true)
                            call.resolve(r)
                        }
                    }
                }
            } finally {
                audioRecord.stop()
                audioRecord.release()
                stream.release()
            }
            val r = JSObject()
            r.put("transcript", "")
            r.put("final", true)
            r.put("stopped", true)
            call.resolve(r)
        }.also { it.start() }
    }

    @PluginMethod
    fun stopListening(call: PluginCall) {
        recording.set(false)
        recordThread?.join(2000)
        call.resolve()
    }
}
