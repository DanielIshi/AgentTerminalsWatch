package com.spocky.agentterminals;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;

/**
 * Live-Transkript auf dem Geraet: Android SpeechRecognizer mit Teilergebnissen und
 * EXTRA_PREFER_OFFLINE, de-DE. Zeiten (ms) werden hier gemessen, ab start().
 *
 * Events an JS: ready, partial {text, ms}, final {text, ms, firstWordMs}, error {code, message}.
 * Das Mikrofon wird mit stop(), cancel() und bei jedem Ende (final/error) freigegeben
 * (destroy), nie zwischen Aufnahmen gehalten.
 */
@CapacitorPlugin(
    name = "LiveStt",
    permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone") }
)
public class LiveSttPlugin extends Plugin {
    private SpeechRecognizer recognizer;
    private long t0;
    private long firstWordMs = -1;
    private String lastPartial = "";

    @PluginMethod
    public void available(PluginCall call) {
        JSObject o = new JSObject();
        o.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        o.put("onDevice", android.os.Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "permissionResult");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else call.reject("Mikrofon-Berechtigung fehlt");
    }

    private void begin(PluginCall call) {
        final String language = call.getString("language", "de-DE");
        final boolean offline = call.getBoolean("preferOffline", false);
        getActivity().runOnUiThread(() -> {
            try {
                release();
                if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                    call.reject("Spracherkennung auf dem Geraet nicht verfuegbar");
                    return;
                }
                recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                recognizer.setRecognitionListener(new Listener());
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, offline);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
                t0 = SystemClock.elapsedRealtime();
                firstWordMs = -1;
                lastPartial = "";
                recognizer.startListening(i);
                call.resolve();
            } catch (Exception e) {
                release();
                call.reject("Start fehlgeschlagen: " + e.getMessage());
            }
        });
    }

    /** Beendet die Aufnahme; das Endergebnis kommt als Event "final". */
    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) recognizer.stopListening();
            call.resolve();
        });
    }

    /** Verwirft alles und gibt das Mikrofon frei. */
    @PluginMethod
    public void cancel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            release();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        release();
    }

    private void release() {
        if (recognizer != null) {
            try {
                recognizer.cancel();
                recognizer.destroy();
            } catch (Exception ignored) {
                // schon zerstoert
            }
            recognizer = null;
        }
    }

    private long ms() {
        return SystemClock.elapsedRealtime() - t0;
    }

    private static String first(Bundle b, String key) {
        if (b == null) return "";
        ArrayList<String> l = b.getStringArrayList(key);
        return (l == null || l.isEmpty() || l.get(0) == null) ? "" : l.get(0);
    }

    private class Listener implements RecognitionListener {
        @Override public void onReadyForSpeech(Bundle p) {
            JSObject o = new JSObject();
            o.put("ms", ms());
            notifyListeners("ready", o);
        }
        @Override public void onPartialResults(Bundle b) {
            String t = first(b, SpeechRecognizer.RESULTS_RECOGNITION);
            if (t.isEmpty() || t.equals(lastPartial)) return;
            lastPartial = t;
            if (firstWordMs < 0) firstWordMs = ms();
            JSObject o = new JSObject();
            o.put("text", t);
            o.put("ms", ms());
            o.put("firstWordMs", firstWordMs);
            notifyListeners("partial", o);
        }
        @Override public void onResults(Bundle b) {
            String t = first(b, SpeechRecognizer.RESULTS_RECOGNITION);
            if (t.isEmpty()) t = lastPartial;
            JSObject o = new JSObject();
            o.put("text", t);
            o.put("ms", ms());
            o.put("firstWordMs", firstWordMs);
            release(); // Mikrofon frei
            notifyListeners("final", o);
        }
        @Override public void onError(int code) {
            JSObject o = new JSObject();
            o.put("code", code);
            o.put("message", errorName(code));
            o.put("text", lastPartial);
            o.put("ms", ms());
            o.put("firstWordMs", firstWordMs);
            release();
            notifyListeners("error", o);
        }
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rms) {}
        @Override public void onBufferReceived(byte[] buf) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int type, Bundle p) {}
    }

    private static String errorName(int code) {
        switch (code) {
            case SpeechRecognizer.ERROR_AUDIO: return "audio";
            case SpeechRecognizer.ERROR_CLIENT: return "client";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "permissions";
            case SpeechRecognizer.ERROR_NETWORK: return "network";
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: return "network_timeout";
            case SpeechRecognizer.ERROR_NO_MATCH: return "no_match";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: return "busy";
            case SpeechRecognizer.ERROR_SERVER: return "server";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "speech_timeout";
            default: return "code_" + code;
        }
    }
}
