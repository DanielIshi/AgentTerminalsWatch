package com.spocky.agentterminals;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Locale;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Offline-TTS via Android TextToSpeech API.
 * Sprachausgabe ohne Netzwerk — kein API-Aufruf, kein Audio-Datentransfer.
 * Deutsch funktioniert offline auf allen Android-Versionen (eingebaute Engine).
 */
@CapacitorPlugin(name = "OfflineTts")
public class OfflineTtsPlugin extends Plugin implements TextToSpeech.OnInitListener {

    private TextToSpeech tts;
    private volatile boolean ready = false;
    private final AtomicReference<PluginCall> pendingSpeakCall = new AtomicReference<>();

    @Override
    public void load() {
        tts = new TextToSpeech(getContext(), this);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String utteranceId) {}

            @Override
            public void onDone(String utteranceId) {
                PluginCall call = pendingSpeakCall.getAndSet(null);
                if (call != null) {
                    JSObject r = new JSObject();
                    r.put("done", true);
                    call.resolve(r);
                }
            }

            @Override
            public void onError(String utteranceId) {
                PluginCall call = pendingSpeakCall.getAndSet(null);
                if (call != null) call.reject("TTS engine error");
            }
        });
    }

    @Override
    public void onInit(int status) {
        if (status == TextToSpeech.SUCCESS) {
            int result = tts.setLanguage(Locale.GERMAN);
            ready = (result != TextToSpeech.LANG_MISSING_DATA && result != TextToSpeech.LANG_NOT_SUPPORTED);
        }
    }

    /** Spricht den Text und resolvet wenn fertig. Bei laufender Ausgabe: vorher stoppen. */
    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) {
            call.reject("text required");
            return;
        }
        if (!ready) {
            call.reject("TTS not ready");
            return;
        }
        // Laufende Ausgabe unterbrechen, ausstehenden Call abschließen
        PluginCall prev = pendingSpeakCall.getAndSet(call);
        if (prev != null) {
            JSObject r = new JSObject();
            r.put("done", false);
            prev.resolve(r);
        }
        tts.stop();
        call.setKeepAlive(true);
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "atw-tts");
    }

    /** Stoppt laufende Ausgabe sofort. */
    @PluginMethod
    public void stop(PluginCall call) {
        tts.stop();
        PluginCall pending = pendingSpeakCall.getAndSet(null);
        if (pending != null) {
            JSObject r = new JSObject();
            r.put("done", false);
            pending.resolve(r);
        }
        call.resolve();
    }

    /** Prüft ob Deutsch offline verfügbar ist. */
    @PluginMethod
    public void available(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", ready);
        call.resolve(r);
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
    }
}
