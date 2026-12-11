"""hil_probekarten — HIL Probekarten for ATW (GH#5264 Teil A).

Reads pending probekarten from hil_store, accepts Ja/Nein decisions.
Ezent HIL-Karten (source != "atw-test") are never read or changed.

Probekarten = test cards with source="atw-test".
Ezent HIL-Karten = real approval cards (video-pipeline, stripe, etc.).
"""
from __future__ import annotations

import sys
from pathlib import Path

# Ensure SCRIPTS/ is on path (agent_status_api uses same pattern)
# hil_store.py liegt in <clawd>/SCRIPTS/ops (nicht in SCRIPTS selbst).
_HIL_STORE_DIR = (Path(__file__).resolve().parents[0] / ".." / ".." / "clawd" / "SCRIPTS" / "ops").resolve()
if str(_HIL_STORE_DIR) not in sys.path:
    sys.path.insert(0, str(_HIL_STORE_DIR))

_PROBE_SOURCE = "atw-test"


def HilStore():
    """Lazy import of HilStore — enables monkeypatching in tests."""
    from hil_store import HilStore as _H  # noqa: E402
    return _H()


def get_probekarten() -> list[dict]:
    """Return pending probekarten (source=atw-test) from hil_queue.

    Ezent HIL-Karten are filtered out — never returned.
    """
    store = HilStore()
    all_pending = store.list_records(("pending",))
    return [r for r in all_pending if r.get("source") == _PROBE_SOURCE]


def _parse_answer(answer: str) -> str | None:
    """Parse spoken answer -> decision status or None.

    NUR "ja" und "nein" zaehlen (Satzzeichen am Ende und Gross-/Kleinschreibung
    egal). Alles andere ist keine Antwort und nie ein Ja: auch "da", "do", "y",
    "yes", "no", "nu" (Fuellwoerter bzw. andere Sprache).
    """
    a = (answer or "").strip().lower().rstrip(".!?, ")
    if a == "ja":
        return "approved"
    if a == "nein":
        return "rejected"
    return None


def _hat_betrag(record: dict) -> bool:
    """Jede Karte mit amount_eur-Feld (auch 0, Text, NaN) gilt als Geldkarte."""
    return record.get("amount_eur") is not None


def apply_decision(token: str, answer: str) -> dict:
    """Store decision on a probekarten.

    Returns {"ok": True, "token": ..., "status": ...} or
    {"error": ..., "status_code": 400/403}.
    """
    # Verify token belongs to a probekarten
    store = HilStore()
    record = store.read(token)
    if record.get("source") != _PROBE_SOURCE:
        return {"error": "Token is not a probekarten (source != atw-test)", "status_code": 403}

    status = _parse_answer(answer)
    if status is None:
        return {"error": f"Unklare Answer {answer!r} — not recognized as Ja/Nein", "status_code": 400}

    if status == "approved" and _hat_betrag(record):
        # Geld: Sprache allein reicht nicht. Nichts speichern.
        return {"ok": False, "token": token, "status": "bitte_antippen"}

    result = store.record_decision(token, status, approver="ATW", source="atw-test")
    return result
