package com.spocky.agentterminals;

/**
 * Wann pausiert die Sprachaufnahme, wann setzt sie fort (GH#6003)? Ohne Android-Klassen, damit per JUnit pruefbar;
 * die Ereignisse liefert RecordingPausePlugin.
 *
 * Pausiert ist, solange mindestens eine Ursache anliegt (Audiofokus weg, fremde Aufnahme). stop() vergisst alles:
 * was der Nutzer beendet hat, setzt nichts mehr fort.
 */
final class RecordingPausePolicy {
    enum Aktion { PAUSE, RESUME, NICHTS }

    /** Werte wie AudioManager.AUDIOFOCUS_*. */
    static final int FOKUS_GEWINN = 1, FOKUS_VERLOREN = -1, FOKUS_KURZ = -2, FOKUS_LEISER = -3;

    private boolean aktiv;
    private boolean fokusWeg;
    private boolean anruf;
    private boolean fremd;

    void start() {
        stop();
        aktiv = true;
    }

    void stop() {
        aktiv = fokusWeg = anruf = fremd = false;
    }

    Aktion fokus(int aenderung, boolean imAnruf) {
        if (!aktiv) return Aktion.NICHTS;
        String vorher = grund();
        if (aenderung == FOKUS_VERLOREN || aenderung == FOKUS_KURZ || aenderung == FOKUS_LEISER) {
            fokusWeg = true;
            anruf |= imAnruf;
        } else if (aenderung > 0) {
            fokusWeg = anruf = false;
        }
        return wechsel(vorher);
    }

    Aktion fremdeAufnahme(boolean laeuft) {
        if (!aktiv) return Aktion.NICHTS;
        String vorher = grund();
        fremd = laeuft;
        return wechsel(vorher);
    }

    /** PAUSE auch dann erneut, wenn aus einer laufenden Pause ein Anruf wird: die Oberflaeche muss das wissen. */
    private Aktion wechsel(String vorher) {
        String jetzt = grund();
        if (jetzt.equals(vorher)) return Aktion.NICHTS;
        if (jetzt.isEmpty()) return Aktion.RESUME;
        return vorher.isEmpty() || jetzt.equals("anruf") ? Aktion.PAUSE : Aktion.NICHTS;
    }

    boolean pausiert() {
        return fokusWeg || fremd;
    }

    /** "anruf", "aufnahme", "ton" oder "" (nicht pausiert). */
    String grund() {
        if (anruf) return "anruf";
        if (fremd) return "aufnahme";
        return fokusWeg ? "ton" : "";
    }

    /**
     * Nach dauerhaftem Fokusverlust: zwei Messungen in Folge ohne Wiedergabe und kein Anruf. Modus 3 zaehlt nicht,
     * den setzt auch unser eigener WebView.
     */
    static boolean andereAppFertig(boolean liefVorher, boolean laeuftJetzt, int modus) {
        return !liefVorher && !laeuftJetzt && modus != 1 && modus != 2;
    }

    /** Fremd ist jede Aufnahme-Sitzung, die beim Start noch nicht offen war (eigene: Aufnahme und Blackbox). */
    static boolean fremdeSitzung(int[] eigene, int[] aktuell) {
        for (int id : aktuell) {
            boolean bekannt = false;
            for (int e : eigene) bekannt |= e == id;
            if (!bekannt) return true;
        }
        return false;
    }

    /**
     * Klingeln (1) und Gespraech (2) sind immer ein Anruf. Kommunikationsmodus (3, VoIP) nur, wenn er erst nach dem
     * Start kam: Chromium setzt ihn auch fuer unsere eigene Blackbox mit Echo-Unterdrueckung.
     */
    static boolean istAnruf(int modusBeimStart, int modusJetzt) {
        return modusJetzt == 1 || modusJetzt == 2 || (modusJetzt == 3 && modusBeimStart != 3);
    }
}
