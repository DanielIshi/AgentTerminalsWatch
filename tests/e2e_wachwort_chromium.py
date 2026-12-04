"""Echter Browser-Test des Wachworts gegen das GEBAUTE dist (nicht gegen Mocks).

    python3 tests/e2e_wachwort_chromium.py [dist-ordner]

Chromium mit Fake-Mikrofon spielt tests/fixtures/wakeword/jarvis2.wav ("Hey Jarvis, wie ist das
Wetter heute?", 16 kHz) in Dauerschleife. Die App laeuft im Modus WACHWORT; wasm und Modelle kommen
von apps.agentic-movers.com/atw-assets/ (cross-origin, wie in Capacitor unter https://localhost).
Erfolg = Anzeige wechselt von "hoert auf Hey Jarvis" auf "Aufnahme laeuft".
Kein pytest-Test: braucht Netz zum Asset-Host und echtes Chromium; Ausgabe ist der Beleg.
"""
from __future__ import annotations

import functools
import http.server
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

PROJECT = Path(__file__).resolve().parent.parent
WAV = PROJECT / "tests" / "fixtures" / "wakeword" / "jarvis2.wav"
LAUSCHT = "hört auf Hey Jarvis"
AUFNAHME = "Aufnahme läuft"


def serve(dist: Path) -> socketserver.TCPServer:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(dist))
    handler.log_message = lambda *a, **k: None  # type: ignore[attr-defined]
    srv = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main() -> int:
    dist = Path(sys.argv[1]) if len(sys.argv) > 1 else PROJECT / "dist"
    srv = serve(dist)
    url = f"http://localhost:{srv.server_address[1]}/"
    wasm_antworten: list[str] = []
    with sync_playwright() as p:
        b = p.chromium.launch(args=[
            "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
            f"--use-file-for-fake-audio-capture={WAV}",
        ])
        ctx = b.new_context(permissions=["microphone"])
        ctx.add_init_script(
            "localStorage.setItem('CapacitorStorage.voice.micMode','wachwort');"
            "localStorage.setItem('CapacitorStorage.voice.user','pruef');"
            "localStorage.setItem('CapacitorStorage.voice.password','pruef');"
        )
        page = ctx.new_page()
        page.on("response", lambda r: wasm_antworten.append(f"{r.status} {r.url}") if "atw-assets" in r.url else None)
        page.on("pageerror", lambda e: print("pageerror:", e))
        page.goto(url)
        page.get_by_test_id("mic-status").filter(has_text=LAUSCHT).wait_for(timeout=90_000)
        print("1 Anzeige:", LAUSCHT)
        page.get_by_test_id("mic-status").filter(has_text=AUFNAHME).wait_for(timeout=60_000)
        print("2 Anzeige:", AUFNAHME, "(Wachwort ausgeloest)")
        b.close()
    srv.shutdown()
    for a in wasm_antworten:
        print("asset", a)
    ok = bool(wasm_antworten) and all(a.startswith("200 ") for a in wasm_antworten)
    print("ERGEBNIS", "OK" if ok else "FEHLER: Asset-Antworten nicht alle 200")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
