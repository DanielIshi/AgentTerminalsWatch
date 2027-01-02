# AgentTerminalsWatch

**Native Watch CEO app:** `native/` extends the preserved installed-app candidate `com.spockymagicai.agentterminals` (1.1-ceo). Signed task gateway: `gateway/`. Build, tests, deployment evidence and the unresolved original-signing-key issue: [docs/WATCH_CEO_RELEASE.md](docs/WATCH_CEO_RELEASE.md). The generated APK is currently a preview, not a verified in-place device update.

The React/Capacitor app below is a separate package.

Android app (Capacitor + Vite/React) — zeigt den Status aller SpockyMagicAI-Agenten in Echtzeit.

**App-ID:** `com.spocky.agentterminals` | **Version:** 0.1.0

## Architektur

```
src/          React-Frontend (Vite)
dist/         Build-Output → Capacitor webDir
android/      Capacitor-Android-Projekt (Gradle)
agent_status_api.py   Backend-API (FastAPI, Port 8765)
stripe_webhook.py     Stripe-Webhook für App-Käufe
tests/        pytest-Suite (99 Tests)
```

## Release: Web, OTA und APK aus EINEM Commit (GH#4952)

```bash
scripts/release.sh            # Web + OTA + APK (APK nur bei nativen Aenderungen noetig)
scripts/release.sh --no-apk   # nur Web und OTA-Live-Update
```

**Dauerregel (Daniel, 02.01.2027, 02:25 per Sprache):** Ist eine Fassung fertig und sind die Tests gruen, wird sie sofort per OTA
veroeffentlicht, ohne Rueckfrage. Daniel tippt selbst unter Info auf "Aktualisieren". Danach ihm die neue Nummer nennen.
Geld, Zugaenge, Loeschen und Nachrichten an Dritte sind davon nicht beruehrt.
Testrechner: `ATW_TEST_HOST=claude@100.83.124.107` (dell-7740).

- Web: `/var/www/agentic-movers/apps/atw/` (= `dashboard.agentic-movers.com/atw/`, hinter Login).
- Fernseher (GH#6159): dieselbe Web-Adresse mit `#fernseher` zeigt nur die Review-Karten im Vollbild, mit Pfeiltasten und OK.
  Nur ansehen, gleiche Anmeldung, kein Mikrofon.
- OTA (selbst gehostet, kein Cloud-Dienst): `https://apps.agentic-movers.com/atw-live/version.json` + `bundle-<commit>.zip`,
  SHA-256 im Manifest, Rollback ueber `notifyAppReady`, Aktivierung nur ausserhalb eines laufenden Gespraechs.
- APK: wird auf gpu-server-1 gebaut (`scripts/build_apk_remote.sh`), `versionName` = `1.x-<commit>`.
- Pruefung: `build <commit>` im Footer und in der Info-Ansicht, `dist/version.json`, `aapt dump badging`. Alle drei zeigen denselben Hash.
- Fassaden-Adressen (Tailscale zuerst): `src/config/fassade.json`. Referenz der Optik: `docs/referenz/`.

## Lokale Entwicklung

```bash
npm install
npm run dev          # Vite Dev-Server
```

## Android-Build (Debug)

```bash
npm run build        # dist/ erstellen
npx cap sync android # Sync in android/
cd android && ./gradlew assembleDebug
adb install app/build/outputs/apk/debug/app-debug.apk
```

## Android-Release-Build (Play Store)

Voraussetzung: Keystore muss von Daniel generiert worden sein (docs/APK_RELEASE_SIGNING.md).

```bash
export ATW_KEYSTORE_PATH="/pfad/zu/atw-release.jks"
export ATW_KEYSTORE_PASSWORD="..."
export ATW_KEY_ALIAS="atw-release"
export ATW_KEY_PASSWORD="..."

npm run build
npx cap sync android
cd android && ./gradlew bundleRelease
# → android/app/build/outputs/bundle/release/app-release.aab
```

## Tests

```bash
python3 -m pytest tests/ -q   # 99 Tests
```

## Play Store Deployment

Siehe `docs/APK_RELEASE_SIGNING.md` und GH#1753 für den vollständigen Deployment-Plan.
