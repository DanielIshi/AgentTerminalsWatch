package com.spocky.agentterminals;

import static com.spocky.agentterminals.RecordingPausePolicy.Aktion.NICHTS;
import static com.spocky.agentterminals.RecordingPausePolicy.Aktion.PAUSE;
import static com.spocky.agentterminals.RecordingPausePolicy.Aktion.RESUME;
import static com.spocky.agentterminals.RecordingPausePolicy.FOKUS_GEWINN;
import static com.spocky.agentterminals.RecordingPausePolicy.FOKUS_KURZ;
import static com.spocky.agentterminals.RecordingPausePolicy.FOKUS_LEISER;
import static com.spocky.agentterminals.RecordingPausePolicy.FOKUS_VERLOREN;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

/** GH#6003: Aufnahme pausiert, wenn eine andere App den Ton braucht, und setzt von selbst fort. */
public class RecordingPausePolicyTest {

    private RecordingPausePolicy p;

    @Before
    public void aufnahmeLaeuft() {
        p = new RecordingPausePolicy();
        p.start();
    }

    // Fall 1: andere App spielt Ton (Audiofokus)
    @Test
    public void jederFokusVerlustPausiertUndGewinnSetztFort() {
        for (int verlust : new int[] { FOKUS_KURZ, FOKUS_LEISER, FOKUS_VERLOREN }) {
            p.start();
            assertEquals("Verlust " + verlust, PAUSE, p.fokus(verlust, false));
            assertEquals("ton", p.grund());
            assertEquals(RESUME, p.fokus(FOKUS_GEWINN, false));
            assertFalse(p.pausiert());
        }
    }

    @Test
    public void gewinnOhneVorherigePauseTutNichts() {
        assertEquals(NICHTS, p.fokus(FOKUS_GEWINN, false));
    }

    // Fall 2: andere App nimmt auf
    @Test
    public void fremdeAufnahmePausiertBisSieEndet() {
        assertEquals(PAUSE, p.fremdeAufnahme(true));
        assertEquals("aufnahme", p.grund());
        assertEquals(NICHTS, p.fremdeAufnahme(true));
        assertEquals(RESUME, p.fremdeAufnahme(false));
    }

    @Test
    public void nurNeueSitzungenSindFremd() {
        int[] eigene = { 11, 12 };
        assertFalse(RecordingPausePolicy.fremdeSitzung(eigene, new int[] { 12, 11 }));
        assertFalse(RecordingPausePolicy.fremdeSitzung(eigene, new int[0]));
        assertTrue(RecordingPausePolicy.fremdeSitzung(eigene, new int[] { 11, 12, 99 }));
    }

    @Test
    public void fortsetzenErstWennAlleUrsachenWegSind() {
        assertEquals(PAUSE, p.fokus(FOKUS_KURZ, false));
        assertEquals(NICHTS, p.fremdeAufnahme(true));
        assertEquals(NICHTS, p.fokus(FOKUS_GEWINN, false));
        assertTrue(p.pausiert());
        assertEquals("aufnahme", p.grund());
        assertEquals(RESUME, p.fremdeAufnahme(false));
    }

    // Fall 3: Telefonanruf
    @Test
    public void anrufPausiertUndSetztNachGespraechsendeFort() {
        assertEquals(PAUSE, p.fokus(FOKUS_KURZ, true));
        assertEquals("anruf", p.grund());
        assertEquals(RESUME, p.fokus(FOKUS_GEWINN, false));
    }

    @Test
    public void wirdAusTonEinAnrufWirdDerGrundNeuGemeldet() {
        assertEquals(PAUSE, p.fokus(FOKUS_LEISER, false));
        assertEquals(PAUSE, p.fokus(FOKUS_KURZ, true));
        assertEquals("anruf", p.grund());
    }

    @Test
    public void anrufWirdAmAudioModusErkannt() {
        // AudioManager: 0 normal, 1 klingelt, 2 Gespraech, 3 Kommunikation (VoIP, aber auch unser eigener WebView)
        assertTrue(RecordingPausePolicy.istAnruf(0, 1));
        assertTrue(RecordingPausePolicy.istAnruf(0, 2));
        assertTrue(RecordingPausePolicy.istAnruf(2, 2));
        assertTrue(RecordingPausePolicy.istAnruf(0, 3));
        assertFalse(RecordingPausePolicy.istAnruf(3, 3));
        assertFalse(RecordingPausePolicy.istAnruf(0, 0));
    }

    // Dauerhafter Verlust: Android schickt kein GAIN, wir holen den Fokus selbst zurueck
    @Test
    public void fokusWirdErstNachZweimalStilleZurueckgeholt() {
        assertTrue(RecordingPausePolicy.andereAppFertig(false, false, 0));
        assertTrue(RecordingPausePolicy.andereAppFertig(false, false, 3)); // eigener WebView
        assertFalse(RecordingPausePolicy.andereAppFertig(true, false, 0));
        assertFalse(RecordingPausePolicy.andereAppFertig(false, true, 0));
        assertFalse(RecordingPausePolicy.andereAppFertig(false, false, 1));
        assertFalse(RecordingPausePolicy.andereAppFertig(false, false, 2));
    }

    // Nutzer hat selbst gestoppt: kein Fortsetzen
    @Test
    public void nachStoppDurchDenNutzerWirdNichtFortgesetzt() {
        p.fokus(FOKUS_KURZ, false);
        p.fremdeAufnahme(true);
        p.stop();
        assertFalse(p.pausiert());
        assertEquals(NICHTS, p.fokus(FOKUS_GEWINN, false));
        assertEquals(NICHTS, p.fremdeAufnahme(false));
    }

    @Test
    public void ohneAufnahmeWirdNichtPausiert() {
        p.stop();
        assertEquals(NICHTS, p.fokus(FOKUS_VERLOREN, false));
        assertEquals(NICHTS, p.fremdeAufnahme(true));
    }

    @Test
    public void neueAufnahmeBeginntOhneAlteUrsachen() {
        p.fremdeAufnahme(true);
        p.stop();
        p.start();
        assertFalse(p.pausiert());
        assertEquals(PAUSE, p.fokus(FOKUS_KURZ, false));
        assertEquals(RESUME, p.fokus(FOKUS_GEWINN, false));
    }
}
