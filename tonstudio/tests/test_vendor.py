"""A1: Klang-Bibliothek und Klangbank liegen vollständig, unverändert und mit Lizenz im Modul."""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from pathlib import Path

import pytest

MODULE = Path(__file__).resolve().parents[1]
VENDOR = MODULE / "frontend" / "vendor" / "spessasynth"
STRETCH = MODULE / "frontend" / "vendor" / "signalsmith"
OSMD = MODULE / "frontend" / "vendor" / "osmd"
ASSETS = MODULE / "backend" / "assets"
SF_SHA = "8a3141fa94f096648795266261b277bfaedb1f9427ca3fc3549badff179639d1"
META = {"MANIFEST.json", "HERKUNFT.md"}


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _files(root: Path) -> set[str]:
    return {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}


@pytest.mark.parametrize("root", [VENDOR, STRETCH, OSMD, ASSETS], ids=["bibliothek", "dehnen", "noten", "klangbank"])
def test_dateien_stimmen_mit_manifest_und_nichts_extra(root):
    files = json.loads((root / "MANIFEST.json").read_text())["files"]
    assert _files(root) - META == set(files)
    for rel, digest in files.items():
        assert _sha(root / rel) == digest, rel


def test_versionen_und_lizenzen():
    packages = json.loads((VENDOR / "MANIFEST.json").read_text())["packages"]
    assert {n: p["version"] for n, p in packages.items()} == {
        "spessasynth_lib": "4.4.13", "spessasynth_core": "4.4.16", "stb-vorbis": "0.0.8", "fflate": "0.8.3"}
    for p in packages.values():
        text = (VENDOR / p["dir"] / "LICENSE").read_text()
        assert ("Apache License" if p["license"] == "Apache-2.0" else "MIT License") in text
        assert p["version"] in (VENDOR / "HERKUNFT.md").read_text()


def test_dehnen_ist_die_datei_aus_dem_paket():
    """SHA-256 von `package/SignalsmithStretch.mjs` aus dem Paket, dessen `integrity` im Manifest steht."""
    paket = json.loads((STRETCH / "MANIFEST.json").read_text())["packages"]["signalsmith-stretch"]
    assert paket["version"] == "1.3.2" and paket["license"] == "MIT" and "1.3.2" in (STRETCH / "HERKUNFT.md").read_text()
    assert _sha(STRETCH / "SignalsmithStretch.js") == "97530b11d5bc01015af4cde40d6aa55ff10c40aa1294ca4c8c5762027d517a46"
    assert "MIT License" in (STRETCH / "LICENSE").read_text()


def test_notenblatt_ist_die_datei_aus_dem_paket_mit_allen_lizenzen():
    """SHA-256 von `package/build/opensheetmusicdisplay.min.js` aus dem Paket, dessen `integrity` im Manifest steht."""
    pakete = json.loads((OSMD / "MANIFEST.json").read_text())["packages"]
    assert pakete["opensheetmusicdisplay"]["version"] == "3.0.0" and pakete["opensheetmusicdisplay"]["license"] == "BSD-3-Clause"
    assert _sha(OSMD / "opensheetmusicdisplay.min.js") == "919b33bdc0e8142dec5f5d1c596535ed654a04447bc9c609f195c5907ddd5454"
    assert set(pakete) == {"opensheetmusicdisplay", "vexflow", "jszip", "pako", "typescript-collections", "loglevel", "lie", "immediate", "setimmediate"}
    for name, p in pakete.items():
        text = " ".join((OSMD / p["text"]).read_text().split())
        assert ("Redistributions in binary form" if name == "opensheetmusicdisplay" else "Permission is hereby granted, free of charge") in text, name
    assert "VexFlow 1.2.93" in (OSMD / "HERKUNFT.md").read_text()


def test_nur_die_importe_wurden_geaendert():
    """Ersetzte Importe zurückgedreht ergibt byte-genau das Original aus dem npm-Paket."""
    changed = json.loads((VENDOR / "MANIFEST.json").read_text())["changed"]
    assert set(changed) == {"lib/index.js", "lib/index.d.ts", "core/index.js"}
    for rel, c in changed.items():
        text = (VENDOR / rel).read_bytes().decode()
        for old, new in c["imports"].items():
            assert text.count(f"from {new};") == 1
            text = text.replace(f"from {new};", f"from {old};")
        assert hashlib.sha256(text.encode()).hexdigest() == c["original_sha256"], rel


def test_klangbank_ist_die_gepruefte_datei():
    manifest = json.loads((ASSETS / "MANIFEST.json").read_text())
    assert manifest["files"]["FluidR3Mono_GM.sf3"] == SF_SHA == _sha(ASSETS / "FluidR3Mono_GM.sf3")
    assert "Permission is hereby granted, free of charge" in (ASSETS / "FluidR3Mono_GM.LICENSE.txt").read_text()


def test_frontend_kennt_dieselbe_pruefsumme():
    """Die SHA-256 ist im Browser der Cache-Schlüssel: weicht sie ab, würde eine alte Datei weiterbenutzt."""
    assert SF_SHA in (MODULE / "frontend" / "engine" / "soundfont.ts").read_text()


def test_importe_sind_ohne_npm_aufloesbar():
    """Der Kern hat keine dieser Abhängigkeiten: jeder Import zeigt auf eine mitgelieferte Datei."""
    pattern = re.compile(r"""^(?:import|export)\b[^;\n]*?\bfrom\s*["']([^"']+)["']""", re.M)
    found = 0
    for src in [*VENDOR.rglob("*.js"), *VENDOR.rglob("*.d.ts")]:
        for target in pattern.findall(src.read_text()):
            found += 1
            assert target.startswith("."), f"{src.name} importiert das Paket {target}"
            assert (src.parent / target).resolve().is_file(), f"{src.name} importiert {target}"
    assert found >= 5


def test_keine_quellkarten_und_nichts_von_gitignore_verschluckt():
    assert not list(VENDOR.rglob("*.map"))
    paths = [str(p) for root in (VENDOR, STRETCH, OSMD, ASSETS) for p in root.rglob("*") if p.is_file()]
    try:
        r = subprocess.run(["git", "check-ignore", "--no-index", *paths], cwd=MODULE, capture_output=True, text=True)
    except FileNotFoundError:
        pytest.skip("git fehlt")
    if r.returncode == 128:
        pytest.skip("kein Git-Checkout")
    assert r.stdout == ""


def test_bibliothek_wird_nur_nachgeladen():
    """Statischer Import würde rund 1 MB in den Start des Kerns ziehen (Budget). Nur Typen sind erlaubt."""
    for src in (MODULE / "frontend").rglob("*.ts*"):
        if "vendor" in src.parts or ".test." in src.name:
            continue
        for line in src.read_text().splitlines():
            if re.search(r"""from\s+["'][^"']*vendor/""", line):
                assert line.startswith("import type ") or '?url"' in line, f"{src.name}: {line}"


def test_importe_ueberstehen_gen_modules():
    """gen-modules.mjs im Kern entfernt ein Modul still, wenn ein „../“-Import keine Datei trifft (z. B. „?url“)."""
    for src in (MODULE / "frontend").rglob("*.ts*"):
        for target in re.findall(r"""from\s+["'](\.\.[^"']+)["']""", src.read_text()):
            base = (src.parent / target).resolve()
            hits = [base, Path(f"{base}.ts"), Path(f"{base}.tsx"), base / "index.tsx"]
            assert any(h.exists() for h in hits), f"{src.name}: {target}"
