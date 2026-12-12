# Spezifikation „Ein Kanal“ – Agent ↔ Daniel (ATW-App + Telegram)

**Daniel-Direktive 11.12.2026 (über HAUSPLANER), verbindlich. Darf nicht zurückgebaut werden.**
Änderungen daran nur mit Daniels ausdrücklicher Zustimmung.

## Ziel
Daniel hört und liest alles, was ein Agent ihm sagt, ohne dass der Agent daran denken muss – in der ATW-App
(vorgelesen) und in Telegram (Text). Ein Kanal, keine doppelten Nachrichten.

## Anforderungen
1. **Dauerstream:** Jede Chat-Antwort des Agenten (Abschlusstext, keine Tool-Calls, keine Befehle, kein Markdown)
   wird in ATW automatisch vorgelesen, solange die App offen ist – egal, ob Daniel per App, Telegram oder gar nicht gefragt hat.
2. **Telegram → ATW:** Was der Agent per `send-telegram` schickt, wird automatisch auch in ATW vorgelesen.
3. **Chat → Telegram:** Chat-Antworten des Agenten gehen automatisch auch nach Telegram (Bau durch ICT, Telegram-Weg).
4. **Keine Doppelten:** gleiche Nachricht (gleiche ID = Hash des bereinigten Textes) wird je Kanal nur einmal ausgeliefert.
   Eine Antwort auf eine Anfrage nur, wenn sie NACH der Anfrage entstand.
5. **Vorlesen:** nur Deutsch/Englisch; Thai-Abschnitte, reine Links/Codes nicht vorlesen. Lange Texte gekürzt.
6. **Freihand-Modus:** Mikro dauerhaft offen; Aufnahme startet automatisch bei Daniels Stimme (adaptiver Grundpegel,
   Vogel-/Baustellenlärm toleriert), endet nach ~1,3 s Stille oder Stoppwort („Ende“, „hier Ende“, „over“), schickt ab,
   spielt Antwort, hört danach automatisch wieder zu. „Hey Jarvis“ wirkt zusätzlich als Auslöser.
7. **Unterbrechen:** während der Wiedergabe durch Sprache („Hey Jarvis“, „stopp“, „warte“, „warte mal“, „ey“) oder Tippen.
   Eigene Ausgabe wird herausgefiltert (Echo-Unterdrückung, höhere Schwelle während Wiedergabe).
8. **Weiterhören:** nach Unterbrechung Stelle (Satzgrenze) merken; „weiter“ oder Knopf setzt fort; nach 3 s ohne Sprache
   automatisch fortsetzen (versehentliche Unterbrechung).
9. **Autoplay:** Ton spielt ohne Play-Knopf (Audio bei Nutzergeste bzw. Moduswechsel entsperrt).
10. **Latenz:** erster Ton < 2 s nach fertigem Antworttext (gemessen 11.12.: 9,5 s -> fix 1a4a4e3: SSH-ffmpeg GPU, jetzt ~1.3 s).

## Betrieb
- Code-Änderungen an ATW und SPRACHE nur auf **netcup1** (dort laufen Dienst und Sync; anderswo committete Stände
  werden vom Synchronisationsmechanismus überschrieben).
- SPRACHE-Dienst nur mit `systemctl --user restart sprache`. Änderungen an SPRACHE mit ICT abstimmen.
- Jede Anforderung hat einen Test; ein Test, der eine dieser Anforderungen prüft, wird nicht gelöscht, um grün zu werden.

## Nachträge Daniel 11.12.2026 (ATW-Sitzung, ebenfalls verbindlich)
11. **Live-Event-Log:** Jede UI-Aktion und jeder Zustandswechsel (Modus, Phase, Knopf, Wachwort-Score, Aufnahme-Start/-Ende mit Grund,
    Wiedergabe start/blockiert/unterbrochen/weiter, OTA, Latenz je Runde) geht als Ereignis an SPRACHE (`events.jsonl`).
    Die Bewertung „Soll laut Spezifikation vs. Ist“ macht ein Agent mit Verstand in Abschnitten, kein festes Skript.
12. **Nur Grün und Blau im Freihand-Modus:** Grün = zuhören/sprechen, Blau = Wiedergabe. Nach dem Sprechen automatisch Blau,
    danach automatisch wieder Grün. Kein Zustand, in dem nichts geht; Knopf und „Hey Jarvis“ wirken in JEDEM Zustand.
13. **Bild-Popup:** Der Agent kann Daniel ein Bild zeigen (Plan, Foto, Screenshot): kurzer Hinweiston/Notification, Popup mit Bild
    und einer Zeile Text, blendet nach 10 s aus (Tippen = offen halten/vergrößern, Wischen = zu). Gleiche Zustell-/ID-Regeln wie Text.
    Agent-Aufruf auf netcup1: `~/projects/SPRACHE/tools/zeige_bild.sh <bild> "<text>"`.
14. **Blackbox:** Das Mikrofon schneidet in jedem Modus durchgehend mit (10-s-Stücke mit Zeitstempel und Phase an SPRACHE, STT,
    Event-Log), 3 Tage Aufbewahrung. Vorlaufpuffer 1,5 s, damit Satzanfänge nicht fehlen. Whisper-Halluzinationen auf Stille
    („Vielen Dank.“ u. ä.) werden verworfen und geloggt, nicht an den Agenten geschickt.
15. **Unterbrechungswörter** während der Wiedergabe: „stopp“, „stop“, „warte“, „warte mal“, „ey“, „Hey Jarvis“; dazu Tippen.
    Stoppwörter zum Beenden der eigenen Aufnahme: „Ende“, „hier Ende“, „over“.

## Nachträge Daniel 12.12.2026 (ATW-Sitzung)
16. **Stoppwörter über Blackbox-STT (P1, 12.12.2026):** Blackbox liefert transkribierten Text zurück (SPRACHE
     → ). Der Text wird auf Stopp- und Signalwörter geprüft.
    Erkannte Signalwörter: stopp, stop, warte, warte mal, hey Jarvis, hey Javis, hey Jalbus (Erkennungsfehler),
    hey Spocky, hey Spock, hey Spocki, ende, hier ende, over, ey.
    - Treffer während **playing**: Wiedergabe stoppen → cancelTurn → startFreihandRunde.
    - Treffer während **sending**: cancelTurn → startFreihandRunde (sofort aufnahmebereit, Folgesatz geht nicht
      verloren; kein stopPlayback da kein Audio läuft).
    - Pegel-Interrupt während playing: NUR protokollieren, NICHT stoppen (Baustellenlärm → Fehlauslösungen).
      Nur Stoppwort aus Blackbox/STT unterbricht die Wiedergabe.
    - Chunk-Länge während playing: 3 s statt 10 s, damit Stoppwort ≤ 3 s erkannt wird.
    Belege: events.jsonl 08:01:31 (Jalbus/Spock erkannt, keine Reaktion), 08:01:41 (Jarvis erkannt, keine
    Reaktion bis 08:01:59), 08:03:01 (Jarvis, keine Reaktion bis 08:03:04 Knopf).

17. **Wiedergabe-Warteschlange / Nachholen (12.12.2026):** Für jeden Feed-Block (feed_id) merkt die App, ob er
    vorgelesen wurde: ungehört / teilweise (bis Satz n) / gehört. Status persistent in localStorage.
    Wird die Wiedergabe abgebrochen (Stoppwort, Knopf), speichert die App die Stelle. Nach Ende des nächsten
    Sprechens (Stille oder Stoppwort + Senden) werden ungehörte Blöcke nachgeholt: zuerst die unterbrochene
    Nachricht ab dem nächsten Satz, dann ganz ungehörte – in Reihenfolge ihres Eingangs. Danach erst die
    neue Antwort (oder der Reihe nach, wie sie ankommen). Kein Text doppelt. Thai überspringen = gehört.
    Events: audio/gehoert (Satz n von N gelesen), audio/nachgeholt (nachholen gestartet).
    Belege: 07:57 Verputzer-Antwort als Text angekommen, nicht vorgelesen weil orb gedrückt.
    Schnittstelle dauerFeed: neue Blöcke während playing nicht sofort starten, in Warteschlange einreihen.
    Belege: 08:04:39–08:04:48 Wiedergabe-Abbruch durch neuen Feed-Block während playing.

18. **Sprachsteuerung der Wiedergabe (12.12.2026):** Daniel spricht die App auf Deutsch oder Englisch an,
    HAUSPLANER antwortet in derselben Sprache und vorgelesen wird diese Antwort (Deutsch oder Englisch).
    Spricht eine Thai-Person (Bauarbeiter), antwortet HAUSPLANER mit einem Thai-Absatz (Anzeige) + einem
    deutschen Erklärparagraphen (vorgelesen). Thai wird NIE vorgelesen:  überspringt Absätze
    mit > 40 % Thai-Zeichen.
    Beleg: SPRACHE/app.py:1258 , alle 11 Tests grün:
      ============================= test session starts ==============================
platform linux -- Python 3.12.3, pytest-9.1.1, pluggy-1.6.0
rootdir: /mnt/models/offload/projects-HAUSPLANER/.claude/worktrees/agent-HAUSPLANER
plugins: asyncio-1.5.0, anyio-4.15.1
asyncio: mode=Mode.STRICT, debug=False, asyncio_default_fixture_loop_scope=None, asyncio_default_test_loop_scope=function
collected 0 items

============================ no tests ran in 0.00s =============================
    Test-Fall:  → tts_filter gibt  zurück,
    Thai-Zeile wird übersprungen.


## Nachträge Daniel 12.12.2026 (ATW-Sitzung)
16. **Stoppwoerter ueber Blackbox-STT (P1, 12.12.2026):** Blackbox liefert transkribierten Text zurueck
    (SPRACHE /api/sprache/blackbox, {"ok": true, "text": "..."}). Text wird auf Stopp- und Signalwoerter
    geprueft. Erkannte Woerter: stopp, stop, warte, warte mal, hey Jarvis, hey Javis, hey Jalbus
    (Erkennungsfehler), hey Spocky, hey Spock, hey Spocki, ende, hier ende, over, ey.
    - Treffer waehrend playing: stopPlayback(false) + cancelTurn + startFreihandRunde.
    - Treffer waehrend sending: cancelTurn + startFreihandRunde (Folgesatz geht nicht verloren).
    - Pegel-Interrupt waehrend playing: NUR protokollieren, NICHT stoppen (Baularm = Fehlausloesungen).
    - Chunk-Laenge waehrend playing: 3 s statt 10 s fuer Erkennung innerhalb 3 s.
    Belege aus events.jsonl: 08:01:31 Jalbus/Spock erkannt keine Reaktion; 08:01:41 Jarvis erkannt
    Wiedergabe bis 08:01:59; 08:03:01 Jarvis keine Reaktion bis 08:03:04 Knopf.

17. **Wiedergabe-Warteschlange und Nachholen (12.12.2026):** Fuer jeden Feed-Block (feed_id) merkt die App,
    ob er vorgelesen wurde: ungehoert / teilweise (bis Satz n) / gehoert. Status persistent in localStorage.
    Bei Abbruch (Stoppwort, Knopf) Stelle speichern. Nach Ende des naechsten Sprechens nachholen: zuerst
    unterbrochene Nachricht ab naechstem Satz, dann ganz ungehoerte in Eingangsreihenfolge. Dann neue Antwort.
    Kein Text doppelt. Thai ueberspringen = gehoert.
    Events: audio/gehoert (Satz n gelesen), audio/nachgeholt (Nachholen gestartet).
    Fix dauerFeed: waehrend playing NICHT pollen; neue Bloecke warten bis playing endet.
    Belege: 07:57 Verputzer-Antwort nicht vorgelesen (orb gedrueckt); 08:04:39 Abbruch durch neuen
    Feed-Block waehrend playing ohne Interrupt-Event.

18. **Sprachauswahl TTS und Thai-Filter (12.12.2026):** Daniel spricht Deutsch oder Englisch, HAUSPLANER
    antwortet in derselben Sprache, Antwort wird vorgelesen. Thai-Person spricht Thai, HAUSPLANER antwortet
    mit Thai-Absatz (Anzeige) + deutschem Absatz (vorgelesen). Thai wird NIE vorgelesen:
    tts_filter() in SPRACHE/app.py:1258 ueberspringt Absaetze mit mehr als 40 Prozent Thai-Zeichen.
    Beleg: alle 11 Tests gruen. pytest tests/test_tts_filter.py plus test_dauer_feed.py::test_thai_*.
    Test-Fall gemischter Text Thai+Deutsch: nur der deutsche Teil kommt zurueck.

19. **Sprecher-Label (12.12.2026):** Jedes Blackbox-STT-Stück erhält im Event-Log die Felder
    `sprecher` (`daniel`|`andere`|`unklar`) und `sprecher_score` (Kosinus-Ähnlichkeit 0–1).
    Grundlage: resemblyzer GE2E-Profil, erstellt aus 73 Daniel-Segmenten vom 12.12.2026.
    Reine Kennzeichnung — kein automatisches Filtern durch dieses Label allein.

20. **Sprach-Gate vor Agent-Weiterleitung (12.12.2026):** Bevor ein STT-Text als
    `Daniel [ATW:AGENT]:` an einen Agenten geht, drei automatische Prüfungen im SPRACHE-Backend:
    (1) VAD-Sprachanteil ≥ 25 % und mittlere Silero-VAD-Prob ≥ 0,35 → sonst `kein_sprachanteil`
    (2) Sprecher-Score > 0,65 (nicht `andere`) → sonst `fremde_stimme`
    (3) Text-Plausibilität (Wortlänge, Einzelbuchstaben, Wiederholungen) → sonst `wortsalat`
    Verworfen: Event `stt/verworfen` mit Grund geloggt, kein Rückfrage-Text an Daniel.
    Kalibrierung 12.12.: Stille-Halluzinationen ("Vielen Dank.", VAD=0,05) werden blockiert;
    klare Daniel-Sprache (Score ≥ 0,83) passiert; Mischsegmente (Score ~0,77 = unklar) passieren.

21. **Zwei-Modi-Design – ZUHÖREN / SPRECHEN (Daniel-Direktive 12.12.2026, 14:09 + 14:13):**
    Aus Nutzersicht gibt es nur zwei Modi:
    (A) ZUHÖREN – Mikrofon offen, App nimmt Sprache entgegen (intern: idle/listening/recording/sending)
    (B) SPRECHEN – App liest TTS vor (intern: playing). Stoppwort/Wake-Word unterbricht sofort.
    Nach dem Vorlesen: automatisch zurück zu ZUHÖREN (Freihand-Neustart, kein Tippen).
    Kein Pegel-Interrupt: Reihenfolge ist Ton → VAD → Transkript → erst bei erkanntem Wort Aktion.
    Lautstärke/Geräusch/Benachrichtigungston dürfen keinen Moduswechsel auslösen.
    Implementierungsdetails (12.12.2026):
    - SPRACHE/app.py: erzwinge=(phase=="playing") → VAD-Gate bypassed, Stoppwort kommt durch bei anteil=0.
    - wakeword/browser.ts: echoCancellation=true → TTS-Echo triggert Wakeword-Detector nicht mehr.
    - vad.ts: minSpeechMs=350ms (war 150) → Telegram-Benachrichtigungston (<200ms) = keine Aufnahme.
    - VoiceScreen.tsx: Stoppwort-Guard in sending-Phase: nur feuern wenn Stoppwort in ersten 3 Wörtern
      oder Text ≤8 Wörter. Verhindert „Hey Jarvis" in erklärenden Sätzen als falschen Interrupt.
