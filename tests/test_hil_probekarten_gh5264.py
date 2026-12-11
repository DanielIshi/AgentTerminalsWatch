"""GH#5264 Teil A, Nachschaerfung. Nur Mock, nie der echte Speicher.

1. Nur "ja"/"nein" zaehlen; Fuellwoerter und Fremdsprachen sind unklar.
2. Karte mit Betrag: "ja" speichert nichts, Ergebnis "bitte_antippen".
3. Importpfad zeigt auf das Verzeichnis, in dem hil_store.py liegt (.../SCRIPTS/ops).
"""
from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

import hil_probekarten as hp


def _karte(betrag):
    return {"token": "probe-x", "status": "pending", "source": "atw-test",
            "title": "Probe", "amount_eur": betrag, "recipient": "Testperson"}


@pytest.fixture
def store(monkeypatch):
    s = MagicMock()
    monkeypatch.setattr(hp, "HilStore", lambda: s)
    return s


# -- 1: nur ja / nein --------------------------------------------------------

@pytest.mark.parametrize("wort", ["da", "do", "y", "yes", "n", "no", "nu", "neni",
                                  "Yes", "NO", "jein", "ja nein", "nein ja", "ja aber nicht",
                                  "vielleicht", "", "  ", "ja ja", "ja?", "nein?", "Ja ?", "ja,", "ja?!"])
def test_nur_ja_nein_zaehlen(wort):
    assert hp._parse_answer(wort) is None


@pytest.mark.parametrize("wort,erwartet", [("ja", "approved"), ("Ja", "approved"),
                                           (" JA. ", "approved"), ("nein", "rejected"),
                                           ("Nein!", "rejected")])
def test_ja_nein_werden_erkannt(wort, erwartet):
    assert hp._parse_answer(wort) == erwartet


@pytest.mark.parametrize("wort", ["da", "yes", "no", "y", "nu"])
def test_fuellwort_speichert_nichts(store, wort):
    store.read.return_value = _karte(None)
    r = hp.apply_decision("probe-x", wort)
    assert r["status_code"] == 400
    store.record_decision.assert_not_called()


# -- 2: Betrag -> bitte antippen --------------------------------------------

@pytest.mark.parametrize("betrag", [10.0, 25.5, 0, 0.0, "12", float("nan")])
def test_ja_bei_betrag_wird_nicht_gespeichert(store, betrag):
    store.read.return_value = _karte(betrag)
    r = hp.apply_decision("probe-x", "ja")
    assert r.get("status") == "bitte_antippen"
    assert r.get("ok") is False
    assert not r.get("error")
    store.record_decision.assert_not_called()


def test_ja_ohne_betrag_wird_gespeichert(store):
    store.read.return_value = _karte(None)
    store.record_decision.return_value = {"ok": True, "token": "probe-x", "status": "approved"}
    r = hp.apply_decision("probe-x", "ja")
    assert r["status"] == "approved"
    store.record_decision.assert_called_once_with(
        "probe-x", "approved", approver="ATW", source="atw-test")


def test_nein_bei_betrag_darf_per_sprache(store):
    store.read.return_value = _karte(25.5)
    store.record_decision.return_value = {"ok": True, "token": "probe-x", "status": "rejected"}
    r = hp.apply_decision("probe-x", "nein")
    assert r["status"] == "rejected"
    store.record_decision.assert_called_once()


def test_fremde_karte_bleibt_403_auch_bei_ja(store):
    k = _karte(None)
    k["source"] = "video-pipeline"
    store.read.return_value = k
    assert hp.apply_decision("probe-x", "ja")["status_code"] == 403
    store.record_decision.assert_not_called()


# -- 3: Importpfad -----------------------------------------------------------

def test_importpfad_ist_scripts_ops():
    d = Path(hp._HIL_STORE_DIR)
    assert d.parts[-2:] == ("SCRIPTS", "ops")
    assert str(d) in sys.path
