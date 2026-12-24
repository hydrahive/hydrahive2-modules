"""K3: Die fertige Datei klingt wie die Wiedergabe. Der Player des Studios spielt im echten Browser, aufgenommen wird, was in den Lautsprecher
geht. Die Datei kommt aus einem Export „wie im Mischpult“ und läuft durch die echten Routen und ffmpeg des Servers."""
from __future__ import annotations

import base64
import math
import re
import shutil
import subprocess
from array import array

import pytest
from test_engine_browser import browser, chromium, port  # noqa: F401 - Fixtures
from test_export_browser import los  # noqa: F401 - Fixture

from conftest import MOD_PREFIX, PROJECT_ID

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg fehlt")
P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
HOECHSTENS_LU = HOECHSTENS_DB = 0.5
FENSTER_S = 0.25
LEISE_DB = -50          # darunter hört man im Mix nichts mehr
# Was der Vergleich merken muss. Jeder Fall verstellt im exportierten Song genau eine Sache, siehe FALSCH in export_page.js
FAELLE = ["lauter", "kurve", "blende", "limiter", "hall", "effekt", "note", "spaeter"]


def _ffmpeg(daten: bytes, *eingabe: str) -> tuple[array, dict[str, float]]:
    """Klang als f32le mit 48 kHz, dazu Lautheit und Spitzen"""
    basis = ["ffmpeg", "-hide_banner", "-nostats", *eingabe, "-i", "pipe:0"]
    roh = subprocess.run([*basis, "-ar", "48000", "-ac", "2", "-f", "f32le", "-"], input=daten, capture_output=True, check=True, timeout=60).stdout
    log = subprocess.run([*basis, "-af", "ebur128=peak=true+sample", "-f", "null", "-"], input=daten, capture_output=True, check=True, timeout=60).stderr.decode()
    werte, dazwischen = (float(x) for x in re.findall(r"Peak:\s+(-?[\d.]+) dBFS", log)[-2:])
    return array("f", roh), {"lufs": float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1]), "spitze": werte, "dazwischen": dazwischen}


def _pegel(klang: array) -> list[float]:
    """Effektivwert in dB je Fenster und Seite"""
    n = round(FENSTER_S * 48000)
    return [10 * math.log10(sum(v * v for v in klang[2 * a + seite:2 * (a + n):2]) / n + 1e-12) for a in range(0, len(klang) // 2 - n, n) for seite in (0, 1)]


def _unterschied(a: tuple, b: tuple) -> dict:
    paare = [(abs(x - y), i // 2 * FENSTER_S, round(x, 2), round(y, 2)) for i, (x, y) in enumerate(zip(_pegel(a[0]), _pegel(b[0]))) if max(x, y) > LEISE_DB]
    return {"lu": abs(a[1]["lufs"] - b[1]["lufs"]), "db": max(paare)[0], "stelle": max(paare)[1:], "fenster": len(paare)}


def _gleich(u: dict) -> bool:
    return u["lu"] <= HOECHSTENS_LU and u["db"] <= HOECHSTENS_DB


def _datei(los, client, kopf, falsch=None, rate=48000) -> tuple[bytes, dict]:  # noqa: F811
    """Exportiert im Browser und lässt den echten Server daraus die WAV-Datei machen."""
    o = los("hochgeladen", "alles", falsch, rate)
    assert o["step"] == "done", o["fehler"]
    song = client.post(f"{P}/songs", json={"title": "Alles"}, headers=kopf).json()["id"]
    export = client.post(f"{P}/exports", json={**o["order"], "song_id": song}, headers=kopf).json()
    assert client.put(f"{P}/exports/{export['export_id']}/parts/0", content=base64.b64decode(o["pcm"]), headers=kopf).status_code == 200
    assert client.post(f"{P}/exports/{export['export_id']}/finish", headers=kopf).status_code == 200
    return client.get(f"{P}/exports/{export['export_id']}/file", headers=kopf).content, o


def test_datei_klingt_wie_die_wiedergabe(los, client, auth_headers):  # noqa: F811
    datei, o = _datei(los, client, auth_headers)
    assert datei[:4] == b"RIFF" and o["report"]["over"] is None
    live = los("wiedergabe", "alles", o["report"]["duration"])
    assert live["luecken"][-1] == 0, f"Keine Aufnahme ohne Lücken: {live['luecken']}"
    assert live["reduktion"] < -2, "der Limiter muss arbeiten"
    a = _ffmpeg(base64.b64decode(live["klang"]), "-f", "f32le", "-ar", str(live["rate"]), "-ac", "2")
    print("\nWiedergabe", live["rate"], "Hz", a[1], "Versuche", len(live["luecken"]), "Limiter", live["reduktion"])
    # Der Browser spielt mit der Rate des Geräts, die Datei hat ihre eigene: Klingen müssen beide gleich.
    for rate, (inhalt, o) in {48000: (datei, o), 44100: _datei(los, client, auth_headers, rate=44100)}.items():
        b = _ffmpeg(inhalt)
        u = _unterschied(a, b)
        print("Datei", rate, "Hz", b[1], "Abstand", u)
        assert u["fenster"] > 60 and _gleich(u), rate
        assert b[1]["spitze"] <= -2.99 and o["report"]["truePeakDb"] == pytest.approx(b[1]["dazwischen"], abs=0.2)
    # Gegenprobe: Ein verstellter Song darf nicht als gleich durchgehen.
    for falsch in FAELLE:
        v = _unterschied(a, _ffmpeg(_datei(los, client, auth_headers, falsch)[0]))
        print("Gegenprobe", falsch, v)
        assert not _gleich(v), falsch
