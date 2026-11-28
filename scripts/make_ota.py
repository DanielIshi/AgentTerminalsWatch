#!/usr/bin/env python3
"""Baut aus dist/ das OTA-Bundle (ZIP) und die version.json fuer das selbst gehostete Live-Update.

    make_ota.py <dist> <ausgabeordner> <commit> <basis-url>

Reihenfolge ist Absicht: erst das ZIP, dann version.json (atomar: .tmp.<pid> + os.replace).
Ein Geraet darf nie ein Manifest sehen, dessen ZIP noch nicht liegt. Die Pruefsumme im
Manifest ist die SHA-256 des ZIPs; das Plugin lehnt ein abweichendes Bundle ab.
"""
import hashlib
import json
import os
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

VERSION_PREFIX = "web-"  # gleiche Regel wie versionOf() in src/ota/updater.ts


def _zip_dist(dist: Path, target: Path) -> None:
    tmp = target.with_name(f"{target.name}.tmp.{os.getpid()}")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(dist.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(dist).as_posix())
    os.replace(tmp, target)


def _prune(out: Path, keep: int, current: str) -> None:
    zips = sorted(out.glob("bundle-*.zip"), key=lambda p: p.stat().st_mtime, reverse=True)
    survivors = {current}
    for p in zips:
        if len(survivors) >= keep:
            break
        survivors.add(p.name)
    for p in zips:
        if p.name not in survivors:
            p.unlink()


def build_ota(dist: Path, out: Path, commit: str, base_url: str, keep: int = 3) -> dict:
    dist, out = Path(dist), Path(out)
    if not commit:
        raise RuntimeError("commit fehlt")
    if not base_url.startswith("https://"):
        raise RuntimeError(f"basis-url muss https sein: {base_url}")
    if not (dist / "index.html").is_file():
        raise RuntimeError(f"{dist}/index.html fehlt, Bundle waere leer")
    out.mkdir(parents=True, exist_ok=True)
    name = f"bundle-{commit}.zip"
    target = out / name
    _zip_dist(dist, target)
    manifest = {
        "commit": commit,
        "version": VERSION_PREFIX + commit,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "url": f"{base_url.rstrip('/')}/{name}",
        "sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
    }
    tmp = out / f"version.json.tmp.{os.getpid()}"
    tmp.write_text(json.dumps(manifest) + "\n")
    os.replace(tmp, out / "version.json")
    _prune(out, keep, name)
    return manifest


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    print(json.dumps(build_ota(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4])))
