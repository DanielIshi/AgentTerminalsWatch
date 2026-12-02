package com.spocky.agentterminals;

import android.Manifest;
import android.content.Intent;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/** Brueckenstueck: Web-Schicht startet/stoppt den Vordergrunddienst und erhaelt die Tasten der Benachrichtigung. */
@CapacitorPlugin(
        name = "ReadAloud",
        permissions = {@Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})}
)
public class ReadAloudPlugin extends Plugin {
    private static volatile ReadAloudPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    /** Vom Dienst aufgerufen: "pause" oder "stop". */
    static void notifyAction(String action) {
        ReadAloudPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("action", action);
        p.notifyListeners("action", o);
    }

    @PluginMethod
    public void start(PluginCall call) {
        // Android 13+: ohne Benachrichtigungserlaubnis bleibt der Dienst unsichtbar (er laeuft trotzdem); einmal fragen.
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "startNachBerechtigung");
            return;
        }
        starte(call);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void startNachBerechtigung(PluginCall call) {
        starte(call); // auch bei Ablehnung starten: der Dienst arbeitet, nur ohne sichtbare Benachrichtigung
    }

    private void starte(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), ReadAloudService.class).setAction(ReadAloudService.ACTION_START);
            i.putExtra(ReadAloudService.EXTRA_TEXT, call.getString("text", "Antworten werden vorgelesen"));
            ContextCompat.startForegroundService(getContext(), i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Vordergrunddienst nicht startbar: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), ReadAloudService.class));
        call.resolve();
    }
}
