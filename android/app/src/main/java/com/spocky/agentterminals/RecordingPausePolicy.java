package com.spocky.agentterminals;

/** Stub (GH#6003, Test zuerst). */
final class RecordingPausePolicy {
    enum Aktion { PAUSE, RESUME, NICHTS }
    static final int FOKUS_GEWINN = 1, FOKUS_VERLOREN = -1, FOKUS_KURZ = -2, FOKUS_LEISER = -3;
    void start() {}
    void stop() {}
    Aktion fokus(int aenderung, boolean anruf) { return Aktion.NICHTS; }
    Aktion fremdeAufnahme(boolean aktiv) { return Aktion.NICHTS; }
    boolean pausiert() { return false; }
    String grund() { return ""; }
    static boolean fremdeSitzung(int[] eigene, int[] aktuell) { return false; }
    static boolean istAnruf(int modusBeimStart, int modusJetzt) { return false; }
}
