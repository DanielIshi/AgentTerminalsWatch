package com.spocky.agentterminals;

import android.content.Context;
import android.media.AudioManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Stellt vor jeder Sprachausgabe sicher, dass der Medienkanal hoerbar ist, und meldet den Zustand.
 * Hintergrund (P0 29.11.): Antworten kamen vom Server an, die Wiedergabe blieb stumm. Nach Mikrofon-
 * und SpeechRecognizer-Nutzung kann Android im Kommunikationsmodus bleiben (Hoerer/leiser Kanal)
 * oder den Medienkanal stummgeschaltet lassen.
 */
@CapacitorPlugin(name = "AudioOut")
public class AudioOutPlugin extends Plugin {

    @PluginMethod
    public void prepare(PluginCall call) {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        JSObject o = new JSObject();
        if (am == null) {
            call.reject("AudioManager nicht verfuegbar");
            return;
        }
        int modeBefore = am.getMode();
        boolean mutedBefore = am.isStreamMute(AudioManager.STREAM_MUSIC);
        boolean speakerBefore = am.isSpeakerphoneOn();
        try {
            if (modeBefore != AudioManager.MODE_NORMAL) {
                am.setMode(AudioManager.MODE_NORMAL); // Kommunikationsmodus verlassen
                if (!speakerBefore && !am.isWiredHeadsetOn() && !am.isBluetoothA2dpOn()) am.setSpeakerphoneOn(true);
            }
            if (mutedBefore) am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0);
        } catch (Exception e) {
            o.put("fehler", String.valueOf(e.getMessage()));
        }
        o.put("modeBefore", modeBefore);
        o.put("mode", am.getMode());
        o.put("mutedBefore", mutedBefore);
        o.put("muted", am.isStreamMute(AudioManager.STREAM_MUSIC));
        o.put("musicVol", am.getStreamVolume(AudioManager.STREAM_MUSIC));
        o.put("musicMax", am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        o.put("voiceVol", am.getStreamVolume(AudioManager.STREAM_VOICE_CALL));
        o.put("speaker", am.isSpeakerphoneOn());
        o.put("headset", am.isWiredHeadsetOn() || am.isBluetoothA2dpOn());
        call.resolve(o);
    }
}
