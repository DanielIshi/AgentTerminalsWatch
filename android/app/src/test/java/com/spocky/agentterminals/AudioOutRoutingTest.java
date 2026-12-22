package com.spocky.agentterminals;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.media.AudioDeviceInfo;

import org.junit.Test;

/**
 * AgentTerminalsWatch#13 (Daniel 22.12.2026): Antworten kamen nicht im Bluetooth-Kopfhoerer an.
 * Der Lautsprecher darf nur erzwungen werden, wenn KEIN Kopfhoerer als Ausgabegeraet da ist --
 * gleich ueber welches Profil er verbunden ist (A2DP, HFP/SCO, LE-Audio, Kabel, USB).
 */
public class AudioOutRoutingTest {

    @Test
    public void ohneKopfhoererWirdDerLautsprecherErzwungen() {
        assertTrue(AudioOutPlugin.lautsprecherErzwingen(new int[] {
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }));
    }

    @Test
    public void leereGeraetelisteErzwingtDenLautsprecher() {
        assertTrue(AudioOutPlugin.lautsprecherErzwingen(new int[0]));
    }

    @Test
    public void bluetoothNurUeberHfpZaehltAlsKopfhoerer() {
        // Der Fall aus dem Vorgang: isBluetoothA2dpOn() ist false, der Kopfhoerer haengt per SCO.
        assertFalse(AudioOutPlugin.lautsprecherErzwingen(new int[] {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, AudioDeviceInfo.TYPE_BLUETOOTH_SCO }));
    }

    @Test
    public void jedesKopfhoererProfilVerhindertDenLautsprecher() {
        int[] kopfhoerer = {
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET, 26 /* TYPE_BLE_HEADSET, API 31 */,
            27 /* TYPE_BLE_SPEAKER, API 31 */ };
        for (int typ : kopfhoerer) {
            assertFalse("Typ " + typ, AudioOutPlugin.lautsprecherErzwingen(new int[] {
                AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, typ }));
        }
    }
}
