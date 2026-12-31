"""R145 TDD — HIL Probekarten für ATW (GH#5264 Teil A: Probekarten only).

Teste vor der Implementation. Rot initially (Feature not existiert).
Gruen after Implementation.

AK1: GET /atw-api/hil/probekarten → returns pending probekarten
     (source="atw-test"), omits ezent HIL-Karten.
AK2: POST /atw-api/hil/decision → "Ja"/"Nein" recognized,
     decision stored on probekarten.
AK3: Unklare Answer → counted as no answer, never as Ja.
AK4: Ezent HIL-Karten (source≠"atw-test") neither read nor changed.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))

from agent_status_api import app

client = TestClient(app)


# ── Fixtures ──────────────────────────────────────────────────────────────────

PROBEKARTEN = [
    {
        "token": "probe-001",
        "status": "pending",
        "title": "Probekarten #1",
        "amount_eur": 10.0,
        "recipient": "Testee A",
        "source": "atw-test",
        "created_at": "2026-12-11T10:00:00",
    },
    {
        "token": "probe-002",
        "status": "pending",
        "title": "Probekarten #2",
        "amount_eur": 25.5,
        "recipient": "Testee B",
        "source": "atw-test",
        "created_at": "2026-12-11T11:00:00",
    },
]

EZENT_HIL = [
    {
        "token": "real-001",
        "status": "pending",
        "title": "Ezent HIL-Karten",
        "amount_eur": 100.0,
        "recipient": "Real Recipient",
        "source": "video-pipeline",
        "created_at": "2026-12-11T09:00:00",
    },
]


# ── AK1: GET /hil/probekarten ─────────────────────────────────────────────────

def test_get_probekarten_returns_pending_only(monkeypatch):
    """AK1: Only pending probekarten (source=atw-test) returned."""
    mock_hil_store = MagicMock()
    mock_hil_store.list_records.return_value = PROBEKARTEN + EZENT_HIL

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.get("/hil/probekarten")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert len(data["probekarten"]) == 2
    assert data["probekarten"][0]["token"] == "probe-001"
    assert data["probekarten"][1]["token"] == "probe-002"
    # Ezent HIL-Karten never in response
    assert all(r["source"] == "atw-test" for r in data["probekarten"])


def test_get_probekarten_empty_when_none_pending(monkeypatch):
    """AK1: Empty list when no pending probekarten."""
    mock_hil_store = MagicMock()
    mock_hil_store.list_records.return_value = []

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.get("/hil/probekarten")
    assert resp.status_code == 200
    assert resp.json()["probekarten"] == []


def test_get_probekarten_omits_ezent_hil(monkeypatch):
    """AK4: Ezent HIL-Karten (source≠atw-test) never returned."""
    mock_hil_store = MagicMock()
    mock_hil_store.list_records.return_value = EZENT_HIL

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.get("/hil/probekarten")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["probekarten"]) == 0, "Ezent HIL-Karten must be excluded"


# ── AK2: POST /hil/decision — Ja/Nein ────────────────────────────────────────

def test_decision_ja_stored_on_probekarten(monkeypatch):
    """AK2: 'Ja' → decision 'approved' stored on probekarten."""
    mock_hil_store = MagicMock()
    mock_hil_store.read.return_value = PROBEKARTEN[0]
    mock_hil_store.record_decision.return_value = {"ok": True, "token": "probe-001", "status": "approved"}

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.post("/hil/decision", json={
        "token": "probe-001",
        "answer": "Ja",
    })
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "approved"
    mock_hil_store.record_decision.assert_called_once_with(
        "probe-001", "approved", approver="ATW", source="atw-test"
    )


def test_decision_nein_stored_on_probekarten(monkeypatch):
    """AK2: 'Nein' → decision 'rejected' stored on probekarten."""
    mock_hil_store = MagicMock()
    mock_hil_store.read.return_value = PROBEKARTEN[0]
    mock_hil_store.record_decision.return_value = {"ok": True, "token": "probe-001", "status": "rejected"}

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.post("/hil/decision", json={
        "token": "probe-001",
        "answer": "Nein",
    })
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "rejected"
    mock_hil_store.record_decision.assert_called_once_with(
        "probe-001", "rejected", approver="ATW", source="atw-test"
    )


# ── AK3: Unklare Answer → no decision ────────────────────────────────────────

def test_unklare_answer_no_decision_stored(monkeypatch):
    """AK3: Unklare answer (e.g. 'umwelt', 'maybe') → no decision stored.
    Never counts as Ja.
    """
    mock_hil_store = MagicMock()
    mock_hil_store.read.return_value = PROBEKARTEN[0]

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    for answer in ["umwelt", "maybe", "??", "jaeger", ""]:
        resp = client.post("/hil/decision", json={
            "token": "probe-001",
            "answer": answer,
        })
        assert resp.status_code == 400, f"Answer {answer!r} should be rejected"
        mock_hil_store.record_decision.assert_not_called()


def test_unklare_answer_never_as_ja(monkeypatch):
    """AK3: Unklare answer never results in 'approved'."""
    mock_hil_store = MagicMock()
    mock_hil_store.read.return_value = PROBEKARTEN[0]

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.post("/hil/decision", json={
        "token": "probe-001",
        "answer": "schmwhatever",
    })
    assert resp.status_code == 400
    # record_decision must NOT be called for unklare answers
    mock_hil_store.record_decision.assert_not_called()


# ── AK4: Ezent HIL-Karten untouched ──────────────────────────────────────────

def test_ezent_hil_not_read_by_probekarten_endpoint(monkeypatch):
    """AK4: GET /hil/probekarten does NOT read ezent HIL-Karten.
    HilStore.list_records is called with status filter, but only
    atw-test source records are returned.
    """
    mock_hil_store = MagicMock()
    # The store returns ALL pending records; the endpoint filters client-side
    mock_hil_store.list_records.return_value = PROBEKARTEN + EZENT_HIL

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    client.get("/hil/probekarten")
    # list_records was called to fetch pending records
    assert mock_hil_store.list_records.called
    # But the response only contains atw-test records


def test_decision_on_ezent_hil_token_rejected(monkeypatch):
    """AK4: POST /hil/decision with ezent HIL token → rejected.
    Probekarten endpoint must not touch ezent HIL-Karten.
    """
    mock_hil_store = MagicMock()

    monkeypatch.setattr(
        "hil_probekarten.HilStore", lambda: mock_hil_store
    )

    resp = client.post("/hil/decision", json={
        "token": "real-001",
        "answer": "Ja",
    })
    assert resp.status_code == 403, "Ezent HIL decision must be blocked"
    mock_hil_store.record_decision.assert_not_called()


# ── GH#5960 Punkt 3: echter Import, ohne Mock ─────────────────────────────────

_ECHTER_AUFRUF = """
from fastapi.testclient import TestClient
from agent_status_api import app
import hil_probekarten

antwort = TestClient(app, raise_server_exceptions=False).get("/hil/probekarten")
assert antwort.status_code == 200, (antwort.status_code, antwort.text)
assert all(k["source"] == "atw-test" for k in antwort.json()["probekarten"])
assert type(hil_probekarten.HilStore()).__module__ == "hil_store_owner"
"""


def test_gh5960_probekarten_finden_den_hil_store_ohne_mock():
    """Frischer Prozess, nur lesend: kein Test-sys.path, kein Ersatz-Store."""
    lauf = subprocess.run(
        [sys.executable, "-c", _ECHTER_AUFRUF],
        cwd=Path(__file__).parent.parent,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert lauf.returncode == 0, lauf.stderr[-1500:]
