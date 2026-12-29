"""Daniels Fassung (applicationIdSuffix .daniel) entsteht NUR mit -PatwVariante=daniel.
Die verkaufte Fassung (ohne Property) behaelt applicationId und Version unveraendert."""
from pathlib import Path

GRADLE = (Path(__file__).resolve().parent.parent / "android" / "app" / "build.gradle").read_text()


def test_suffix_nur_ueber_property():
    assert 'findProperty("atwVariante")' in GRADLE
    assert 'applicationIdSuffix ".daniel"' in GRADLE
    assert GRADLE.index('applicationIdSuffix ".daniel"') > GRADLE.index('findProperty("atwVariante")')


def test_verkaufte_application_id_unveraendert():
    assert 'applicationId "com.spocky.agentterminals"' in GRADLE
