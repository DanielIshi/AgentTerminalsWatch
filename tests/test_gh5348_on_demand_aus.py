"""GH#5348: Die Agentenliste zeigte 26 'DEAD' -- gezaehlt wurden Agenten, die
nur bei Bedarf laufen (on_demand=true, keine Sitzung) und ein stillgelegter
(lifecycle=decommissioned). Nicht gestartet ist nicht tot.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from agent_status_api import _build_agents  # noqa: E402

SSOT = {"agents": {
    "ICT": {"server": "netcup1", "role": "hod", "on_demand": False},
    "DATENLAGE": {"server": "netcup1", "role": "staff", "on_demand": True},
    "KLARSEHEN": {"server": "netcup2", "role": "staff", "on_demand": True},
    "VIDEO_WEBAPP": {"server": "gpu-server-1", "on_demand": True, "lifecycle": "decommissioned"},
    "OPERATIONS": {"server": "netcup2", "role": "hod"},
}}
LIVE = {
    "ICT": {"technical_state": "working"},
    "KLARSEHEN": {"technical_state": "idle", "session": "KLARSEHEN"},
    "OPERATIONS": {"technical_state": "down"},
}


def _nach_name():
    return {a.name: a for a in _build_agents(SSOT, LIVE)}


def test_on_demand_ohne_sitzung_ist_aus_nicht_dead():
    a = _nach_name()["DATENLAGE"]
    assert a.state == "OFF", a


def test_on_demand_mit_sitzung_bleibt_live_zustand():
    assert _nach_name()["KLARSEHEN"].state == "WAITING"


def test_stillgelegte_agenten_fehlen():
    assert "VIDEO_WEBAPP" not in _nach_name()


def test_dauerhafter_agent_ohne_sitzung_bleibt_dead():
    assert _nach_name()["OPERATIONS"].state == "DEAD"
