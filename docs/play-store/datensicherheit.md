# Data safety: AgentTerminalsWatch (`com.spocky.agentterminals`)

ENTWURF. Stand 31.12.2026, aus dem Quellcode gelesen, nicht am laufenden Gerät oder Netzverkehr gemessen.

**Gültig für:** `origin/master` d029a54. Diesen Stand lieferte am 31.12. auch das Live-Update aus. Die Zeilennummern gelten für d029a54 (der lokale Zweig lag 14 Commits zurück).
Belege mit `SPRACHE:` stammen aus dem Quellcode des Sprachdienstes (eigenes Projekt); ob der Betrieb ihm entspricht, ist nicht geprüft.

**Achtung, signiertes AAB:** `build/ceo-prio/...4d1c2ca.aab` (versionCode 55) ist älter. Ihm fehlen Vordergrunddienst, Benachrichtigung und Offline-Erkennung. Es enthält aber das Live-Update und lädt damit den aktuellen Web-Code samt Daueraufnahme nach. Vor dem Ausfüllen festlegen, welches Paket hochgeladen wird.

## Kopffragen des Formulars

| Frage | Antwort | Beleg |
|---|---|---|
| Erhebt oder teilt die App Nutzerdaten? | Ja | siehe Tabelle |
| Alle Daten verschlüsselt übertragen? | Erst nach Änderung mit "Ja" beantwortbar. Vorgabe ist HTTPS, aber eine eigene Server-Adresse mit `http://` wird angenommen und Klartextverkehr ist erlaubt | `src/voice/settings.ts:9`, `src/voice/api.ts:76`, `AndroidManifest.xml:12`, `capacitor.config.ts:19-21` |
| Kann man Löschung verlangen? | Kein Weg in der App. Per E-Mail möglich, wenn die GmbH das zusagt: Entscheidung offen | keine Löschfunktion in `src/voice/api.ts` |
| Kontoanlage in der App? | Nein, nur Anmeldung mit vorhandenem Zugang | `src/voice/api.ts:123-140`, `src/voice/VoiceScreen.tsx:1632-1644` |
| Werbung / Werbe-SDK? | Nein, keines gefunden | `package.json` |

## Datenarten

"Wohin": "eigener Server" = Sprachdienst, Vorgabe `dashboard.agentic-movers.com/sprache-api`.

| Datenart (Google-Kategorie) | erhoben | wohin gesendet | verschlüsselt | Zweck | Beleg Datei:Zeile |
|---|---|---|---|---|---|
| Sprach- oder Tonaufnahmen: **Daueraufnahme** ab App-Start, Stücke zu 10 s (1,5 s während der Wiedergabe), auch ohne Tastendruck und unabhängig von "Mikro aus" | ja | eigener Server `/api/sprache/blackbox` (Upload braucht gültige Anmeldung) | ja bei HTTPS | App-Funktion (Stoppwort, Unterbrechen), Fehleranalyse | `src/voice/useBlackbox.ts:24-25,90,127,152`; `src/voice/VoiceScreen.tsx:1199`; `src/voice/api.ts:310-327` |
| Sprachaufnahmen: gesprochene Nachricht | ja | eigener Server `/api/sprache/stream`, `/api/stt` | ja bei HTTPS | App-Funktion | `src/voice/api.ts:185-188,214-231`; `src/voice/recorder.ts:34,93` |
| Sprachaufnahmen: Spracherkennung des Geräts (bevorzugt nicht offline) | ja, Übergabe an den Erkennungsdienst des Geräts (meist Google) | andere App auf dem Gerät, von dort ggf. ins Netz | UNBEKANNT | Live-Mitschrift | `src/voice/liveStt.ts:61`; `LiveSttPlugin.java:75-79` |
| Sprachaufnahmen: Offline-Erkennung und Aktivierungswort | nein, Verarbeitung auf dem Gerät | nirgends | entfällt | App-Funktion | `OfflineSttPlugin.kt:163`; `src/voice/wakeword/browser.ts:47` |
| Andere In-App-Nachrichten: getippter und erkannter Text, Antworten, Verlauf | ja | eigener Server `/api/agent`, `/api/verlauf` | ja bei HTTPS | App-Funktion | `src/voice/api.ts:191,271-286`; `src/chat/ChatView.tsx:63`; `src/voice/VoiceScreen.tsx:1004` |
| Text zum Vorlesen | ja | eigener Server `/api/tts`, dort ggf. an Sprachsynthese-Anbieter | ja bei HTTPS | App-Funktion | `src/voice/api.ts:197-208`; SPRACHE: `app.py:1483-1494,1595` |
| Nutzer-ID (Benutzername) und Passwort | ja | eigener Server `/api/auth/login`; lokal unverschlüsselt in Preferences | Übertragung ja bei HTTPS | Kontoverwaltung, Anmeldung | `src/voice/api.ts:129-133`; `src/voice/settings.ts:90-93` |
| App-Interaktionen: Phasenwechsel, Laufzeiten, Unterbrechungen, Update-Prüfungen, **bis zu 80 Zeichen erkannter Text** | ja | eigener Server `/api/sprache/events` | ja bei HTTPS | Diagnose, Analyse | `src/voice/VoiceScreen.tsx:222,229,237,748,1215,1228,1237,1243`; `src/Root.tsx:81` |
| Geräte- oder andere Kennungen: zufällige, dauerhafte Geräte-ID des Update-Plugins (überlebt Neuinstallation) | **ja** | **Dritter: `plugin.capgo.app/stats`** (Vorgabe des Plugins, nicht abgeschaltet) | ja (HTTPS) | Update-Statistik | `capacitor.config.ts:11-15` (kein `statsUrl`); Plugin 8.54.2 `CapacitorUpdaterPlugin.java:111,845`; `CapgoUpdater.java:2627-2630,3470-3510`; `DeviceIdHelper.java` |
| Diagnose / Absturzdaten: Android-Version, App-Version, App-ID, Installationsquelle, Start-, Update- und Absturzereignisse | **ja** | **Dritter: Capgo**, wie oben | ja | Diagnose | `CapgoUpdater.java:2627-2652`; `CapacitorUpdaterPlugin.java:1738-1750,1888-1925`; `AndroidAppExitReporter.java` |
| IP-Adresse (bei jedem Abruf technisch übertragen) | UNBEKANNT, ob gespeichert | eigener Server, Update-Server, Capgo | ja bei HTTPS | Betrieb | `src/ota/useOta.ts:36`; `vite.config.ts:41` |
| Update-Abruf (alle 20 s) und Nachladen der Aktivierungswort-Dateien | keine Nutzerdaten im Inhalt | `apps.agentic-movers.com` | ja | Live-Update | `src/config/ota.json:3-4`; `src/ota/useOta.ts:36` |
| Name, E-Mail, Telefonnummer, Anschrift, Kontakte, Standort, Fotos, Videos, Dateien, Kalender, Zahlungs- und Gesundheitsdaten | nein, keine Abfrage im Code. Gesprochenes oder Getipptes kann solche Angaben enthalten | entfällt | entfällt | entfällt | Manifest ohne die Berechtigungen; `PricingPage.tsx` wird nirgends eingebunden |
| Fehlerdienst Sentry | nein, kein Ziel im gebauten Paket | entfällt | entfällt | entfällt | `src/main.tsx:7-11`, `src/sentry.ts:58-61` |

## "Geteilt" (Weitergabe an Dritte)

| Empfänger | Vorschlag fürs Formular | Offen |
|---|---|---|
| Capgo (Geräte-ID, Diagnose) | "geteilt: ja", solange kein Auftragsverarbeitungsvertrag belegt ist. Besser: `statsUrl: ""` setzen, dann entfallen beide Zeilen | Vertrag UNBEKANNT |
| Spracherkennung des Geräts | "geteilt: ja" (Google zählt die Übergabe an eine andere App auf dem Gerät als Weitergabe) | Ausnahme für nutzerveranlasste Aktion greift für die Daueraufnahme nicht, für die Mitschrift prüfen |
| Sprachsynthese (Microsoft über edge-tts; Fish Audio, falls Schlüssel gesetzt) und Sprachmodell (Anthropic, Kurzantworten) | Dienstleister, nicht "geteilt", **nur wenn** Verträge bestehen | Verträge und aktiver Weg UNBEKANNT (SPRACHE: `app.py:1247,1483-1595`) |

## Flüchtige Verarbeitung: nein

| Was der Server behält | Dauer | Beleg |
|---|---|---|
| Aufnahmen (Daueraufnahme und gesprochene Runden) mit Transkript | 3 Tage; gelöscht wird erst beim nächsten Upload | SPRACHE: `app.py:166,180-199,2203-2214` |
| Die letzten 30 Aufnahmen als Erkennungsproben | bis zur Verdrängung, ohne Frist | SPRACHE: `app.py:657-671` |
| Chatverlauf | keine Löschung gefunden | SPRACHE: `app.py:790-804` |
| Ereignisprotokoll (ohne Daueraufnahme-Zeilen) | keine Löschung gefunden | SPRACHE: `app.py:2152-2170,2216-2231` |

## Android-Berechtigungen (gebautes APK, Stand 13.12.)

| Berechtigung | Grund | Beleg |
|---|---|---|
| `INTERNET` | Server, Live-Update, Web-Ansichten | `AndroidManifest.xml:52` |
| `RECORD_AUDIO` | Sprechen, Freihand, Aktivierungswort, Daueraufnahme | `AndroidManifest.xml:53`; `useBlackbox.ts:127` |
| `MODIFY_AUDIO_SETTINGS` | Lautsprecher und Stummschaltung für die Wiedergabe | `AndroidManifest.xml:54`; `AudioOutPlugin.java:34-37` |
| `WAKE_LOCK` | Bildschirm an; Vorlesen im Hintergrund | `AndroidManifest.xml:55`; `VoiceScreen.tsx:279`; `ReadAloudService.java:48` |
| `FOREGROUND_SERVICE` | Vorlesen im Hintergrund | `AndroidManifest.xml:56` |
| `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | Dienst vom Typ Medienwiedergabe | `AndroidManifest.xml:37,57`; `ReadAloudService.java:69` |
| `POST_NOTIFICATIONS` | Benachrichtigung mit Pause und Stopp | `AndroidManifest.xml:58`; `ReadAloudPlugin.java` |
| `VIBRATE` | kurze Rückmeldung beim Tippen | `AndroidManifest.xml:59`; `VoiceScreen.tsx:981` |
| `ACCESS_NETWORK_STATE` | nicht im eigenen Manifest; kommt aus eingebundenen Bibliotheken | zusammengeführtes Manifest im APK/AAB |
| `RECEIVE_BOOT_COMPLETED` | wie oben (Hintergrundaufgaben-Bibliothek `androidx.work`) | zusammengeführtes Manifest im APK/AAB |
| `...DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | interne AndroidX-Schutzberechtigung | zusammengeführtes Manifest |

Kein `REQUEST_INSTALL_PACKAGES`, kein Standort, keine Kamera, keine Kontakte. Das Mikrofon ist als nicht zwingend deklariert (`AndroidManifest.xml:60`).

## Punkte, an denen Google ablehnen kann

Als gelesen markierte Seiten wurden am 31.12.2026 unter `support.google.com/googleplay/android-developer/answer/<Nr>` geöffnet (Auszüge per Stichwortsuche, nicht Wort für Wort).

| Nr. | Risiko | Beleg | Richtlinie |
|---|---|---|---|
| 1 | **Daueraufnahme ohne Hinweis und Einwilligung.** Startet mit der App, läuft bei "Mikro aus" weiter, kein Hinweisfenster vor der Mikrofon-Abfrage. Sicherer Ablehnungsgrund. Abhilfe: entfernen oder an ausdrückliche Zustimmung und "Mikro aus" binden | `useBlackbox.ts:42-152`; `VoiceScreen.tsx:1199` | User Data, Prominent Disclosure & Consent, 10144311 (gelesen) |
| 2 | Geräte-ID und Diagnose an Capgo ohne Angabe: Formular falsch, falls vergessen | `capacitor.config.ts:11-15` | User Data 10144311, Data safety 10787469 (gelesen) |
| 3 | **Prüfer kommt nicht hinein.** Anmeldung nötig, Zugang gibt es nur intern; ein Testzugang gäbe dem Prüfer Zugriff auf das echte System. Nötig: eigener Demo-Zugang mit Demo-Daten | `VoiceScreen.tsx:207,1632-1644`; `api.ts:123-127` | Prepare your app for review, 9859455 (gelesen) |
| 4 | Kacheln und Agentenliste zeigen interne Seiten (teils nur im privaten Netz, teils eigene Anmeldung): wirkt defekt oder unfertig | `src/home/tiles.ts:31-32`; `src/config/fassade.json` | Functionality / Minimum functionality (nicht geöffnet) |
| 5 | KI-Antworten ohne Möglichkeit, Inhalte in der App zu melden | keine Meldefunktion in `src/` | AI-Generated Content, 13985936 (gelesen) |
| 6 | Kein Link zur Datenschutzerklärung in der App | keine Fundstelle in `src/` | User Data 10144311 (gelesen) |
| 7 | Live-Update lädt neuen Web-Code ohne Play. JavaScript in der WebView ist von der Verbotsregel ausgenommen; nachgeladener Code darf aber selbst gegen keine Regel verstoßen, und der Data-safety-Stand kann sich damit ohne Store-Update ändern. Native Dateien dürfen so nie nachgeladen werden | `src/ota/updater.ts`; `src/ota/useOta.ts:36` | Device and Network Abuse, 9888379 (gelesen) |
| 8 | Vordergrunddienst: Erklärung samt Demo-Video in der Console. Daneben läuft die Mikrofonaufnahme im Hintergrund weiter, ohne Dienst vom Typ `microphone`; ob Android dann Ton liefert, ist UNBEKANNT | `AndroidManifest.xml:37`; `Root.tsx:127`; `useBlackbox.ts:152` | Foreground service, 13392821 (gelesen) |
| 9 | App-Symbol ist das Capacitor-Standardsymbol (fremdes Zeichen) | `res/mipmap-xxxhdpi/ic_launcher.png` | Impersonation / IP (nicht geöffnet) |
| 10 | Passwort im Klartext und im Android-Backup; HTTP erlaubt | `settings.ts:93`; `AndroidManifest.xml:11-12` | User Data: sichere Verarbeitung, 10144311 (gelesen) |
| 11 | Das Bauskript erzeugt ein Debug-APK. Für Play ein signiertes Release-AAB mit höherem versionCode als 55 nur falls 55 je hochgeladen wurde | `scripts/build_apk_remote.sh:22` | technische Vorgabe |

Geprüft ohne Befund: targetSdk 36 (`android/variables.gradle`), native Bibliotheken mit 16-KB-Ausrichtung (`jniLibs/*/*.so`, per `readelf`).

Nicht aus dem Code belegt und vor dem Verkauf zu klären: Lizenz des Aktivierungswort-Modells `extern/wakeword/hey_jarvis_v0.1.onnx` (keine Lizenzdatei im Repo) und der Name selbst.
