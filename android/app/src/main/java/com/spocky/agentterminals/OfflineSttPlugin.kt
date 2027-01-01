package com.spocky.agentterminals

import android.Manifest
import android.content.pm.ApplicationInfo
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
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Offline-STT via sherpa-onnx (Kroko-DE Zipformer), Deutsch ohne Netz, Modell unter assets/de_zipformer/.
 *
 * Streaming: Nach jedem Audio-Block liefert der Erkenner den bisherigen Text. Aenderungen gehen als
 * Ereignis "partial" {text} an die Oberflaeche (Woerter erscheinen waehrend des Sprechens); Satzenden
 * (Endpoint) werden angehaengt, damit ein langer Text nicht beim ersten Satz stehenbleibt.
 * stop() beendet die Aufnahme und liefert genau ein "final" {text} mit dem ganzen Text; cancel()
 * verwirft ohne Ergebnis. Fehler: Ereignis "error" {message}.
 *
 * Nur Debug-Build: Liegt <filesDir>/debug_stt.wav (16 kHz, mono, 16 Bit PCM), wird sie statt des
 * Mikrofons in Echtzeit eingespeist (Emulator-Test ohne Host-Audio).
 */
@CapacitorPlugin(
    name = "OfflineStt",
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class OfflineSttPlugin : Plugin() {

    @Volatile private var recognizer: OnlineRecognizer? = null
    @Volatile private var loadError: String? = null
    private val loaded = CountDownLatch(1)
    private val recording = AtomicBoolean(false)
    private val cancelled = AtomicBoolean(false)
    private var recordThread: Thread? = null

    /** Das Modell (70 MB) laedt im Hintergrund: load() laeuft im Hauptfaden und hielte den App-Start an. */
    override fun load() {
        Thread {
            try {
                loadModel()
            } finally {
                loaded.countDown()
            }
        }.start()
    }

    /**
     * Ein Absturz in der nativen Bibliothek reisst die App mit und ist nicht fangbar. Der Zaehler steht deshalb
     * vor dem Laden auf der Platte und wird danach geloescht: nach zwei Abstuerzen in Folge bleibt die
     * Offline-Erkennung fuer diese App-Version aus, statt den Start zu verhindern.
     */
    private fun loadModel() {
        val prefs = context.getSharedPreferences("offline_stt", android.content.Context.MODE_PRIVATE)
        val key = "ladeversuche_" + context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        val versuche = prefs.getInt(key, 0)
        if (versuche >= 2) {
            loadError = "nach zwei Abstuerzen beim Laden abgeschaltet"
            return
        }
        prefs.edit().clear().putInt(key, versuche + 1).commit()
        try {
            val config = OnlineRecognizerConfig(
                featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = "de_zipformer/encoder.onnx",
                        decoder = "de_zipformer/decoder.onnx",
                        joiner = "de_zipformer/joiner.onnx"
                    ),
                    tokens = "de_zipformer/tokens.txt",
                    numThreads = 2,
                    provider = "cpu"
                ),
                enableEndpoint = true,
                decodingMethod = "greedy_search"
            )
            recognizer = OnlineRecognizer(assetManager = context.assets, config = config)
        } catch (t: Throwable) {
            // UnsatisfiedLinkError (JNI nicht ladbar) ist ein Error, keine Exception: nicht verschlucken.
            loadError = "${t.javaClass.simpleName}: ${t.message}"
        }
        prefs.edit().clear().commit()
    }

    @PluginMethod
    fun available(call: PluginCall) {
        // Eigener Faden: alle Plugins teilen sich einen, der darf nicht auf das Modell warten.
        Thread {
            loaded.await()
            val r = JSObject()
            r.put("available", recognizer != null)
            loadError?.let { r.put("error", it) }
            call.resolve(r)
        }.start()
    }

    @PluginMethod
    fun start(call: PluginCall) {
        if (recognizer == null) { call.reject("STT not ready: ${loadError ?: "model missing"}"); return }
        if (recording.get()) { call.reject("already recording"); return }
        if (debugWav() == null && getPermissionState("microphone") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "onMicPermission")
            return
        }
        doStart(call)
    }

    @PermissionCallback
    private fun onMicPermission(call: PluginCall) {
        if (getPermissionState("microphone") == com.getcapacitor.PermissionState.GRANTED) doStart(call)
        else call.reject("microphone permission denied")
    }

    private fun debugWav(): File? {
        val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (!debuggable) return null
        return File(context.filesDir, "debug_stt.wav").takeIf { it.isFile }
    }

    private fun emit(event: String, text: String) {
        val o = JSObject()
        o.put("text", text)
        notifyListeners(event, o)
    }

    private fun emitError(message: String) {
        val o = JSObject()
        o.put("message", message)
        notifyListeners("error", o)
    }

    /** Liefert Audio-Bloecke (Float, 16 kHz) an [sink], bis recording false wird oder die Quelle endet. */
    private fun pump(sink: (FloatArray) -> Unit) {
        val wav = debugWav()
        if (wav != null) {
            RandomAccessFile(wav, "r").use { f ->
                f.seek(44) // einfacher PCM-Header
                val block = ByteArray(3200) // 100 ms
                while (recording.get()) {
                    val n = f.read(block)
                    if (n <= 0) break
                    val s = FloatArray(n / 2) { i ->
                        ((block[2 * i].toInt() and 0xff) or (block[2 * i + 1].toInt() shl 8)).toShort() / 32768f
                    }
                    sink(s)
                    Thread.sleep(100)
                }
            }
            return
        }
        val bufSize = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            .coerceAtLeast(4096)
        val ar = AudioRecord(MediaRecorder.AudioSource.MIC, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufSize)
        if (ar.state != AudioRecord.STATE_INITIALIZED) {
            ar.release()
            throw IllegalStateException("AudioRecord nicht initialisiert")
        }
        RecordingPausePlugin.eigeneSitzung(ar.audioSessionId) // sonst gaelte sie als fremde Aufnahme
        ar.startRecording()
        try {
            val buf = ShortArray(bufSize / 2)
            while (recording.get()) {
                val n = ar.read(buf, 0, buf.size)
                if (n <= 0 || RecordingPausePlugin.istPausiert()) continue // GH#6003: fremden Ton verwerfen
                sink(FloatArray(n) { buf[it] / 32768f })
            }
        } finally {
            ar.stop()
            ar.release()
        }
    }

    private fun doStart(call: PluginCall) {
        val rec = recognizer ?: run { call.reject("STT not ready"); return }
        cancelled.set(false)
        recording.set(true)
        recordThread = Thread {
            val stream = rec.createStream()
            val committed = StringBuilder()
            var lastShown = ""
            fun join(cur: String) = (committed.toString() + (if (committed.isNotEmpty() && cur.isNotEmpty()) " " else "") + cur).trim()
            try {
                pump { samples ->
                    stream.acceptWaveform(samples, sampleRate = 16000)
                    while (rec.isReady(stream)) rec.decode(stream)
                    val cur = rec.getResult(stream).text.trim()
                    val shown = join(cur)
                    if (shown.isNotEmpty() && shown != lastShown) {
                        lastShown = shown
                        emit("partial", shown)
                    }
                    if (rec.isEndpoint(stream)) {
                        if (cur.isNotEmpty()) committed.append(if (committed.isNotEmpty()) " " else "").append(cur)
                        rec.reset(stream)
                    }
                }
                if (!cancelled.get()) {
                    // Das Modell rechnet in langen Bloecken: ohne Nachlauf-Stille fehlt das letzte Wort.
                    stream.acceptWaveform(FloatArray(16000 * 3), sampleRate = 16000)
                    stream.inputFinished()
                    while (rec.isReady(stream)) rec.decode(stream)
                    val cur = rec.getResult(stream).text.trim()
                    emit("final", join(cur))
                }
            } catch (t: Throwable) {
                if (!cancelled.get()) emitError("${t.javaClass.simpleName}: ${t.message}")
            } finally {
                recording.set(false)
                stream.release()
            }
        }.also { it.start() }
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        recording.set(false)
        recordThread?.join(4000)
        call.resolve()
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        cancelled.set(true)
        recording.set(false)
        recordThread?.join(2000)
        call.resolve()
    }
}
