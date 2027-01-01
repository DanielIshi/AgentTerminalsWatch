package com.spocky.agentterminals;

import android.media.AudioManager;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Eigene Plugins muessen VOR super.onCreate registriert werden.
        registerPlugin(LiveSttPlugin.class);
        registerPlugin(AudioOutPlugin.class);
        registerPlugin(ReadAloudPlugin.class);
        registerPlugin(OfflineTtsPlugin.class);
        registerPlugin(OfflineSttPlugin.class);
        registerPlugin(RecordingPausePlugin.class);
        super.onCreate(savedInstanceState);
        // Die Lautstaerketasten steuern die Medienlautstaerke (Sprachausgabe), nicht den Anrufkanal.
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
    }
}
