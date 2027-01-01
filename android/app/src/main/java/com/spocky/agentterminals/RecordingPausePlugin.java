package com.spocky.agentterminals;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * GH#6003: Beobachtet zwischen start() und stop(), ob eine andere App den Ton braucht, und meldet
 * "paused"/"resumed" {reason: "anruf"|"aufnahme"|"ton"}. Die Entscheidung trifft RecordingPausePolicy.
 *
 * Quellen: Audiofokus (Wiedergabe und Anrufe), ab Android 10 zusaetzlich die Liste der laufenden Aufnahmen.
 * Keine neue Berechtigung: Anrufe kommen ueber den Fokus, AudioManager.getMode() benennt sie nur.
 * Alles laeuft im Hauptfaden.
 */
@CapacitorPlugin(name = "RecordingPause")
public class RecordingPausePlugin extends Plugin {
    /** Liest der Aufnahmefaden von OfflineSttPlugin: in der Pause verwirft er den Ton. */
    private static volatile boolean pausiert;
    /** Sitzungen eigener AudioRecords, die erst nach start() aufgehen (OfflineSttPlugin). */
    private static final Set<Integer> EIGENE_SPAETE = ConcurrentHashMap.newKeySet();

    private final RecordingPausePolicy policy = new RecordingPausePolicy();
    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager audio;
    private AudioFocusRequest fokusAnfrage;
    private AudioManager.OnAudioFocusChangeListener fokusListener;
    private AudioManager.AudioRecordingCallback aufnahmeListener;
    private int modusBeimStart;
    private Runnable rueckholer;

    static boolean istPausiert() {
        return pausiert;
    }

    static void eigeneSitzung(int sessionId) {
        EIGENE_SPAETE.add(sessionId);
    }

    @PluginMethod
    public void start(PluginCall call) {
        main.post(() -> {
            beende();
            audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            modusBeimStart = audio.getMode();
            policy.start();
            beobachteAufnahmen();
            holeFokus();
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            beende();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        beende();
    }

    private void beende() {
        policy.stop();
        pausiert = false;
        if (audio == null) return;
        if (rueckholer != null) main.removeCallbacks(rueckholer);
        rueckholer = null;
        if (aufnahmeListener != null) audio.unregisterAudioRecordingCallback(aufnahmeListener);
        aufnahmeListener = null;
        // Fokus zurueckgeben: die angehaltene Musik der anderen App laeuft weiter.
        if (fokusListener != null) {
            if (Build.VERSION.SDK_INT >= 26 && fokusAnfrage != null) audio.abandonAudioFocusRequest(fokusAnfrage);
            else audio.abandonAudioFocus(fokusListener);
        }
        fokusListener = null;
        fokusAnfrage = null;
    }

    /** Ohne eigenen Fokus meldet Android keinen Fokusverlust. Nebenwirkung: laufende Musik haelt an. */
    private void holeFokus() {
        // Je Aufnahme ein eigener Listener: verspaetete Meldungen der vorigen Aufnahme laufen ins Leere.
        fokusListener = new AudioManager.OnAudioFocusChangeListener() {
            @Override
            public void onAudioFocusChange(int aenderung) {
                if (fokusListener != this) return;
                melde(policy.fokus(aenderung, RecordingPausePolicy.istAnruf(modusBeimStart, audio.getMode())));
                if (aenderung == AudioManager.AUDIOFOCUS_LOSS) holeSpaeterZurueck();
            }
        };
        int antwort;
        if (Build.VERSION.SDK_INT >= 26) {
            fokusAnfrage = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build())
                    // Ohne dies senkt Android bei MAY_DUCK nur still die Lautstaerke und ruft den Listener nicht.
                    .setWillPauseWhenDucked(true)
                    // Waehrend eines Gespraechs: statt Absage spaeter ein GAIN.
                    .setAcceptsDelayedFocusGain(true)
                    .setOnAudioFocusChangeListener(fokusListener, main)
                    .build();
            antwort = audio.requestAudioFocus(fokusAnfrage);
        } else {
            antwort = audio.requestAudioFocus(fokusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        }
        // Nur DELAYED pausiert: bei einer Absage (FAILED) kaeme nie ein GAIN, die Aufnahme haenge fest.
        if (antwort == AudioManager.AUDIOFOCUS_REQUEST_DELAYED) {
            melde(policy.fokus(RecordingPausePolicy.FOKUS_KURZ, RecordingPausePolicy.istAnruf(modusBeimStart, audio.getMode())));
        }
    }

    /**
     * Nach AUDIOFOCUS_LOSS schickt Android nie ein GAIN. Sobald die andere App nichts mehr spielt, fordern wir den
     * Fokus neu an, sonst bliebe die Aufnahme bis zum Tipp des Nutzers angehalten.
     */
    private void holeSpaeterZurueck() {
        if (rueckholer != null) main.removeCallbacks(rueckholer);
        rueckholer = new Runnable() {
            // Beim Verlust selbst hat die andere App oft noch nicht begonnen: als "lief" zaehlen.
            private boolean lief = true;

            @Override
            public void run() {
                if (rueckholer != this) return;
                boolean laeuft = audio.isMusicActive();
                boolean fertig = RecordingPausePolicy.andereAppFertig(lief, laeuft, audio.getMode());
                lief = laeuft;
                int antwort = AudioManager.AUDIOFOCUS_REQUEST_FAILED;
                if (fertig) {
                    antwort = Build.VERSION.SDK_INT >= 26 ? audio.requestAudioFocus(fokusAnfrage)
                            : audio.requestAudioFocus(fokusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
                }
                if (antwort == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                    rueckholer = null;
                    melde(policy.fokus(RecordingPausePolicy.FOKUS_GEWINN, false));
                } else {
                    main.postDelayed(this, 2000);
                }
            }
        };
        main.postDelayed(rueckholer, 2000);
    }

    private void beobachteAufnahmen() {
        if (Build.VERSION.SDK_INT < 29) return;
        // Was jetzt schon laeuft, sind wir selbst (Aufnahme im WebView, Blackbox).
        final int[] beimStart = sitzungen(audio.getActiveRecordingConfigurations());
        aufnahmeListener = new AudioManager.AudioRecordingCallback() {
            @Override
            public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) {
                if (aufnahmeListener != this) return;
                melde(policy.fremdeAufnahme(RecordingPausePolicy.fremdeSitzung(mitSpaeten(beimStart), sitzungen(configs))));
            }
        };
        audio.registerAudioRecordingCallback(aufnahmeListener, main);
    }

    private static int[] sitzungen(List<AudioRecordingConfiguration> configs) {
        int[] ids = new int[configs.size()];
        for (int i = 0; i < ids.length; i++) ids[i] = configs.get(i).getClientAudioSessionId();
        return ids;
    }

    private static int[] mitSpaeten(int[] beimStart) {
        Integer[] spaete = EIGENE_SPAETE.toArray(new Integer[0]);
        int[] alle = java.util.Arrays.copyOf(beimStart, beimStart.length + spaete.length);
        for (int i = 0; i < spaete.length; i++) alle[beimStart.length + i] = spaete[i];
        return alle;
    }

    private void melde(RecordingPausePolicy.Aktion aktion) {
        if (aktion == RecordingPausePolicy.Aktion.NICHTS) return;
        boolean pause = aktion == RecordingPausePolicy.Aktion.PAUSE;
        String grund = pause ? policy.grund() : "";
        pausiert = pause;
        JSObject o = new JSObject();
        o.put("reason", grund);
        notifyListeners(pause ? "paused" : "resumed", o);
    }
}
