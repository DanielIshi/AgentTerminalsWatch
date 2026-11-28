"""scripts/make_ota.py: Bundle-ZIP + version.json fuer das selbst gehostete OTA-Update."""
import hashlib
import importlib.util
import json
import os
import zipfile
from pathlib import Path

import pytest

SPEC = importlib.util.spec_from_file_location(
    "make_ota", Path(__file__).resolve().parent.parent / "scripts" / "make_ota.py"
)
make_ota = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(make_ota)

BASE = "https://apps.example/atw-live"


def fake_dist(root: Path) -> Path:
    d = root / "dist"
    (d / "assets").mkdir(parents=True, exist_ok=True)
    (d / "index.html").write_text("<html></html>")
    (d / "assets" / "a.js").write_text("x=1")
    return d


def test_zip_hat_index_html_an_der_wurzel_nicht_im_unterordner(tmp_path):
    out = tmp_path / "out"
    make_ota.build_ota(fake_dist(tmp_path), out, "abc1234", BASE)
    with zipfile.ZipFile(out / "bundle-abc1234.zip") as z:
        names = z.namelist()
    assert "index.html" in names
    assert "assets/a.js" in names
    assert not any(n.startswith("dist/") for n in names)


def test_manifest_traegt_hash_des_zips_und_https_url(tmp_path):
    out = tmp_path / "out"
    m = make_ota.build_ota(fake_dist(tmp_path), out, "abc1234", BASE)
    written = json.loads((out / "version.json").read_text())
    assert written == m
    assert written["commit"] == "abc1234"
    assert written["version"] == "web-abc1234"  # gleiche Regel wie src/ota/updater.ts versionOf
    assert written["url"] == f"{BASE}/bundle-abc1234.zip"
    assert written["sha256"] == hashlib.sha256((out / "bundle-abc1234.zip").read_bytes()).hexdigest()


def test_ohne_index_html_wird_nichts_veroeffentlicht(tmp_path):
    d = tmp_path / "dist"
    d.mkdir()
    with pytest.raises(RuntimeError, match="index.html"):
        make_ota.build_ota(d, tmp_path / "out", "abc1234", BASE)
    assert not (tmp_path / "out" / "version.json").exists()


def test_leerer_commit_oder_http_scheitert(tmp_path):
    with pytest.raises(RuntimeError):
        make_ota.build_ota(fake_dist(tmp_path), tmp_path / "o1", "", BASE)
    with pytest.raises(RuntimeError, match="https"):
        make_ota.build_ota(fake_dist(tmp_path), tmp_path / "o2", "abc1234", "http://x/y")


def test_version_json_wird_zuletzt_und_atomar_geschrieben(tmp_path, monkeypatch):
    """Ein Geraet darf nie ein Manifest sehen, dessen ZIP noch nicht liegt."""
    out = tmp_path / "out"
    seen = []
    real_replace = os.replace

    def spy(src, dst):
        seen.append((Path(src).name, Path(dst).name, (out / "bundle-abc1234.zip").exists()))
        return real_replace(src, dst)

    monkeypatch.setattr(os, "replace", spy)
    make_ota.build_ota(fake_dist(tmp_path), out, "abc1234", BASE)
    manifest_step = [s for s in seen if s[1] == "version.json"]
    assert manifest_step and manifest_step[0][2] is True
    assert manifest_step[0][0].startswith("version.json.tmp.")


def test_alte_buendel_werden_aufgeraeumt_das_aktuelle_bleibt(tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    for i in range(6):
        p = out / f"bundle-old{i}.zip"
        p.write_bytes(b"x")
        os.utime(p, (1000 + i, 1000 + i))
    make_ota.build_ota(fake_dist(tmp_path), out, "abc1234", BASE, keep=3)
    left = sorted(p.name for p in out.glob("bundle-*.zip"))
    assert "bundle-abc1234.zip" in left
    assert len(left) == 3
