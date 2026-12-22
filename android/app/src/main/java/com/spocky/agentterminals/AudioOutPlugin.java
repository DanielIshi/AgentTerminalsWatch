package com.spocky.agentterminals;

import android.content.Context;
import android.media.AudioDeviceInfo;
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
            }
            // AgentTerminalsWatch#13: Lautsprecher nur ohne Kopfhoerer -- und mit Kopfhoerer
            // zuruecknehmen, sonst bleibt ein frueher erzwungener Lautsprecher stehen.
            boolean lautsprecher = lautsprecherErzwingen(ausgabeTypen(am));
            if (am.isSpeakerphoneOn() != lautsprecher) am.setSpeakerphoneOn(lautsprecher);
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
        o.put("speakerBefore", speakerBefore);
        o.put("headset", !lautsprecherErzwingen(ausgabeTypen(am)));
        call.resolve(o);
    }

    /** Typen aller aktuellen Ausgabegeraete (AudioDeviceInfo.TYPE_*). */
    static int[] ausgabeTypen(AudioManager am) {
        AudioDeviceInfo[] geraete = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        int[] typen = new int[geraete.length];
        for (int i = 0; i < geraete.length; i++) typen[i] = geraete[i].getType();
        return typen;
    }

    /**
     * true = kein Kopfhoerer da, die Ausgabe soll ueber den Lautsprecher statt den Hoerer gehen.
     * Jedes Kopfhoerer-Profil zaehlt: A2DP, HFP/SCO, LE-Audio (26/27 ab API 31), Kabel, USB.
     * isBluetoothA2dpOn() allein erkannte HFP- und LE-Kopfhoerer nicht (AgentTerminalsWatch#13).
     */
    static boolean lautsprecherErzwingen(int[] typen) {
        for (int t : typen) {
            switch (t) {
                case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                case AudioDeviceInfo.TYPE_USB_HEADSET:
                case 26: // TYPE_BLE_HEADSET
                case 27: // TYPE_BLE_SPEAKER
                    return false;
                default:
                    break;
            }
        }
        return true;
    }
}
