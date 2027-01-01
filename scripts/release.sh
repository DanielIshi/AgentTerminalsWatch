#!/usr/bin/env bash
# EIN Deploy-Lauf fuer Web und APK aus demselben Commit (GH#4952).
#
#   scripts/release.sh [--no-apk] [--no-web]
#
# Laeuft auf netcup1 im Projektordner. Der Commit muss gepusht sein (sonst waere der Hash
# fuer niemanden nachvollziehbar) und der Baum sauber.
#
#   1  Tests (vitest src, gezielt, nice/ionice)
#   2  Web-Bundle mit APP_COMMIT=<hash>, deploy an die bestehende Browser-Adresse
#      (dashboard.agentic-movers.com/atw/ = /var/www/agentic-movers/apps/atw)
#   3  OTA: Bundle-ZIP + version.json nach apps.agentic-movers.com/atw-live/ (Geraete holen sich
#      das Update selbst, ohne Neuinstallation)
#   4  APK: Quellstand per git archive nach gpu-server-1, dort Web+APK bauen, APK zurueckholen
#   5  Gegenprobe: derselbe Hash in Web version.json, OTA version.json und APK versionName
#
# Eine neue APK ist nur noetig, wenn sich Natives aendert; Web-Aenderungen laufen per OTA.
set -euo pipefail
cd "$(dirname "$0")/.."

WEB_ROOT="${ATW_WEB_ROOT:-/var/www/agentic-movers/apps/atw}"
OTA_ROOT="${ATW_OTA_ROOT:-/var/www/agentic-movers/apps/atw-live}"
OTA_BASE="${ATW_OTA_BASE:-https://apps.agentic-movers.com/atw-live}"
ASSET_ROOT="${ATW_ASSET_ROOT:-/var/www/agentic-movers/apps/atw-assets/wakeword}"   # versioniert: <hash>/ (Wachwort-wasm + Modelle, nicht im ZIP)
APK_HOST="${ATW_APK_HOST:-claude@100.110.77.80}"
APK_DIR="${ATW_APK_DIR:-build/atw-release}"      # relativ zu ~ auf APK_HOST
APK_OUT="${ATW_APK_OUT:-$PWD/build}"
DO_WEB=1; DO_APK=1
for a in "$@"; do
  case "$a" in
    --no-apk) DO_APK=0 ;;
    --no-web) DO_WEB=0 ;;
    *) echo "unbekannt: $a" >&2; exit 2 ;;
  esac
done

git fetch -q origin
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
# Nur von master ausliefern (Issue #10, 14.12.2026): OTA aus einem Nebenzweig liess 18 master-Commits weg.
if [ "$BRANCH" != master ] && [ "${ATW_RELEASE_ZWEIG_OK:-0}" != 1 ]; then
  echo "FEHLER: release nur von master (aktuell: $BRANCH). Bewusst anders: ATW_RELEASE_ZWEIG_OK=1" >&2; exit 1
fi
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "FEHLER: Baum nicht sauber, erst committen" >&2; exit 1; }
COMMIT="$(git rev-parse --short=7 HEAD)"
[ -n "$(git branch -r --contains HEAD)" ] || { echo "FEHLER: $COMMIT ist nicht gepusht (auf keinem origin-Zweig)" >&2; exit 1; }
VCODE="$(git rev-list --count HEAD)"
echo "== Release $COMMIT (versionCode $VCODE) =="

# ATW_TEST_HOST=user@host: dieselben Tests am selben Commit auf einem ruhigen Rechner (01.01.2027: auf netcup1
# unter Last dreimal je andere Zeitgrenzen gerissen, auf hetzner 794 gruen). Rot dort bricht genauso ab.
if [ -n "${ATW_TEST_HOST:-}" ]; then
  TDIR="atw-release-test-$COMMIT"
  git archive HEAD | ssh -o ConnectTimeout=10 "$ATW_TEST_HOST" "mkdir -p ~/$TDIR && tar x -C ~/$TDIR"
  rc=0
  ssh "$ATW_TEST_HOST" "cd ~/$TDIR && nice -n 10 npm ci --no-audit --no-fund >/dev/null && nice -n 10 npx vitest run src tests" || rc=$?
  ssh "$ATW_TEST_HOST" "rm -rf ~/$TDIR"
  [ "$rc" = 0 ] || { echo "FEHLER: Tests auf $ATW_TEST_HOST rot (rc=$rc)" >&2; exit 1; }
else
  nice -n 19 ionice -c3 npx vitest run src tests
fi
nice -n 19 ionice -c3 python3 -m pytest tests/test_make_ota.py -q

if [ "$DO_WEB" = 1 ]; then
  APP_COMMIT="$COMMIT" nice -n 19 npx vite build
  [ "$(python3 -c 'import json;print(json.load(open("dist/version.json"))["commit"])')" = "$COMMIT" ] \
    || { echo "FEHLER: dist/version.json traegt nicht $COMMIT" >&2; exit 1; }
  # Wachwort-Assets (aus dem Bundle ausgelagert): nur bei neuem Hash hochladen, VOR Web und OTA, damit
  # kein Geraet ein Bundle holt, dessen Assets noch fehlen. Ein vorhandener Hash-Ordner ist unveraenderlich.
  WAKE_HASH="$(cat build/wake-assets/current)"
  if [ -f "$ASSET_ROOT/$WAKE_HASH/ort-wasm-simd-threaded.wasm" ]; then
    echo "Wachwort-Assets $WAKE_HASH: unveraendert, kein Upload"
  else
    mkdir -p "$ASSET_ROOT/$WAKE_HASH"
    rsync -a "build/wake-assets/$WAKE_HASH/" "$ASSET_ROOT/$WAKE_HASH/"
    echo "Wachwort-Assets $WAKE_HASH: hochgeladen nach $ASSET_ROOT"
  fi
  # Reihenfolge: ZIP und Manifest (make_ota) erst, wenn das Web-Verzeichnis steht.
  mkdir -p "$WEB_ROOT"
  rsync -a --delete dist/ "$WEB_ROOT/"
  python3 scripts/make_ota.py dist "$OTA_ROOT" "$COMMIT" "$OTA_BASE" > /dev/null
  echo "Web: $WEB_ROOT   OTA: $OTA_BASE/version.json"
fi

if [ "$DO_APK" = 1 ]; then
  mkdir -p "$APK_OUT"
  ssh "$APK_HOST" "rm -rf ~/$APK_DIR && mkdir -p ~/$APK_DIR"
  git archive HEAD | ssh "$APK_HOST" "tar -x -C ~/$APK_DIR"
  LABEL="$COMMIT"; [ -n "${ATW_APK_LABEL:-}" ] && LABEL="$ATW_APK_LABEL-$COMMIT"
  ssh "$APK_HOST" "bash ~/$APK_DIR/scripts/build_apk_remote.sh $COMMIT $VCODE $LABEL"
  scp -q "$APK_HOST:$APK_DIR/agentterminals-launcher-$COMMIT.apk" "$APK_OUT/agentterminals-launcher.apk"
  echo "APK: $APK_OUT/agentterminals-launcher.apk"
fi

echo "== Gegenprobe =="
[ "$DO_WEB" = 1 ] && echo "web   $(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["commit"])' "$WEB_ROOT/version.json")"
[ "$DO_WEB" = 1 ] && echo "ota   $(curl -fsS "$OTA_BASE/version.json" | python3 -c 'import json,sys;print(json.load(sys.stdin)["commit"])')"
if [ "$DO_APK" = 1 ]; then
  AAPT="$(ssh "$APK_HOST" 'ls ~/android-sdk/build-tools/*/aapt | tail -1')"
  ssh "$APK_HOST" "$AAPT dump badging ~/$APK_DIR/agentterminals-launcher-$COMMIT.apk | grep -o \"versionName='[^']*'\""
fi
echo "erwartet: $COMMIT"
