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
