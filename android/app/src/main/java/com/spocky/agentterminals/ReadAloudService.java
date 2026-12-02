package com.spocky.agentterminals;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Vordergrunddienst "Vorlesen im Hintergrund" (wie ein Musikplayer): haelt den Prozess samt WebView am Leben,
 * damit Verlauf-Abruf und Sprachausgabe bei Bildschirm aus / App im Hintergrund weiterlaufen.
 * Zeigt eine Medien-Benachrichtigung mit Pause und Stopp; die Tasten gehen als Ereignis an die Web-Schicht
 * (ReadAloudPlugin.notifyAction), die Tonausgabe selbst bleibt im WebView.
 */
public class ReadAloudService extends Service {
    public static final String ACTION_START = "com.spocky.agentterminals.READALOUD_START";
    public static final String ACTION_PAUSE = "com.spocky.agentterminals.READALOUD_PAUSE";
    public static final String ACTION_STOP = "com.spocky.agentterminals.READALOUD_STOP";
    public static final String EXTRA_TEXT = "text";
    private static final String CHANNEL = "readaloud";
    private static final int NOTIF_ID = 4711;

    private MediaSession session;
    private PowerManager.WakeLock wake;

    @Override
    public void onCreate() {
        super.onCreate();
        session = new MediaSession(this, "ATW-Vorlesen");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPause() { ReadAloudPlugin.notifyAction("pause"); }
            @Override public void onStop() { ReadAloudPlugin.notifyAction("stop"); }
        });
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP)
                .setState(PlaybackState.STATE_PLAYING, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                .build());
        session.setActive(true);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "atw:vorlesen");
            wake.setReferenceCounted(false);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : String.valueOf(intent.getAction());
        if (ACTION_STOP.equals(action)) {
            ReadAloudPlugin.notifyAction("stop");
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_PAUSE.equals(action)) {
            ReadAloudPlugin.notifyAction("pause");
            return START_STICKY;
        }
        String text = intent != null && intent.getStringExtra(EXTRA_TEXT) != null
                ? intent.getStringExtra(EXTRA_TEXT) : "Antworten werden vorgelesen";
        Notification n = build(text);
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, n);
        }
        if (wake != null && !wake.isHeld()) wake.acquire();
        return START_STICKY;
    }

    private PendingIntent action(String a, int code) {
        Intent i = new Intent(this, ReadAloudService.class).setAction(a);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification build(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Vorlesen im Hintergrund", NotificationManager.IMPORTANCE_LOW));
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
                .setContentTitle("Agent Terminals")
                .setContentText(text)
                .setContentIntent(content)
                .setOngoing(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause, "Pause", action(ACTION_PAUSE, 1)).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "Stopp", action(ACTION_STOP, 2)).build())
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1));
        return b.build();
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) wake.release();
        if (session != null) {
            session.setActive(false);
            session.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
