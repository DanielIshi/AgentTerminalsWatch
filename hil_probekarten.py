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
_CLAWD = Path(__file__).resolve().parents[0] / ".." / ".." / "clawd" / "SCRIPTS"
if str(_CLAWD) not in sys.path:
    sys.path.insert(0, str(_CLAWD))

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
    """Parse spoken answer → decision status or None.

    Ja/Yes → "approved"
    Nein/No → "rejected"
    Anything else → None (unklare, never counts as Ja).
    """
    a = answer.strip().lower()
    if a in ("ja", "yes", "y", "da", "do"):
        return "approved"
    if a in ("nein", "no", "n", "nu", "neni"):
        return "rejected"
    return None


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

    result = store.record_decision(token, status, approver="ATW", source="atw-test")
    return result
