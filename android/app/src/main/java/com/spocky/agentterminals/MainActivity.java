package com.spocky.agentterminals;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Eigene Plugins muessen VOR super.onCreate registriert werden.
        registerPlugin(LiveSttPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
