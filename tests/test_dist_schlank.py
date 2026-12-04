"""Das OTA-ZIP darf weder die ONNX-Runtime-wasm noch die Wachwort-Modelle tragen.

Befund 04.12.2026: seit cd80427 (Wachwort) wuchs das OTA-ZIP von 242 KB auf 7,1 MB;
onnxruntime-web-wasm (14,8 MB) lag in dist/assets, dazu 3,7 MB Modelle in public/wakeword.
Beides liegt jetzt versioniert unter apps.agentic-movers.com/atw-assets/wakeword/<hash>/
und wird erst im Modus WACHWORT geladen.
"""
from __future__ import annotations

import os
import subprocess
import zipfile
from pathlib import Path

import pytest

PROJECT = Path(__file__).resolve().parent.parent
GRENZE_ZIP = 1_500_000


@pytest.fixture(scope="module")
def gebaut(tmp_path_factory):
    out = tmp_path_factory.mktemp("dist")
    stage = tmp_path_factory.mktemp("stage")
    env = {**os.environ, "APP_COMMIT": "testbau", "ATW_WAKE_STAGE": str(stage)}
    subprocess.run(
        ["nice", "-n", "19", "npx", "vite", "build", "--outDir", str(out), "--emptyOutDir"],
        cwd=PROJECT, env=env, check=True, capture_output=True, timeout=300,
    )
    return out, stage


def test_dist_ohne_wasm_und_modelle(gebaut):
    out, _ = gebaut
    verboten = [p.relative_to(out).as_posix() for p in out.rglob("*") if p.suffix in {".wasm", ".onnx"}]
    assert verboten == []


def test_zip_unter_grenze(gebaut, tmp_path):
    out, _ = gebaut
    z = tmp_path / "b.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in out.rglob("*"):
            if f.is_file():
                zf.write(f, f.relative_to(out).as_posix())
    assert z.stat().st_size < GRENZE_ZIP


def test_assets_liegen_im_stage_unter_hash(gebaut):
    _, stage = gebaut
    h = (stage / "current").read_text().strip()
    namen = {p.name for p in (stage / h).iterdir()}
    assert {"melspectrogram.onnx", "embedding_model.onnx", "hey_jarvis_v0.1.onnx",
            "ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"} <= namen


def test_bundle_zeigt_auf_den_hash_pfad(gebaut):
    out, stage = gebaut
    h = (stage / "current").read_text().strip()
    js = "".join(p.read_text(errors="ignore") for p in (out / "assets").glob("*.js"))
    assert f"https://apps.agentic-movers.com/atw-assets/wakeword/{h}/" in js
