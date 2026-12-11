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
