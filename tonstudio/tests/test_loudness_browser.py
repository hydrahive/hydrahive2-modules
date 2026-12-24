"""J3: Lautheit gegen ffmpeg ``ebur128``, als fertiger Klang und als laufende Messung im Worklet."""
from __future__ import annotations

import io
import math
import random
import re
import shutil
import subprocess
import wave
from array import array

import pytest
import test_engine_browser as motor
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures

RATE = 48000


def _ton(t: float, hz: float, db: float) -> float:
    return 10 ** (db / 20) * math.sin(2 * math.pi * hz * t)


def _signal(name: str) -> bytes:
    zufall = random.Random(3)

    def wert(t: float) -> tuple[float, float]:
        if name == "sinus":
            return (_ton(t, 1000, -20),) * 2
        if name == "tief":
            return (_ton(t, 60, -10),) * 2
        if name == "rauschen":
            return zufall.uniform(-0.3, 0.3), zufall.uniform(-0.3, 0.3)
        if name == "wechselnd":
            return (_ton(t, 440, -12 if int(t / 3) % 2 == 0 else -40),) * 2
        if name == "pausen":
            return (_ton(t, 2000, -18) if int(t / 2) % 2 == 0 else 0.0,) * 2
        return _ton(t, 5000, -15), 0.0                      # nur links

    werte = array("h", (round(32767 * v) for i in range(14 * RATE) for v in wert(i / RATE)))
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(werte.tobytes())
    return out.getvalue()


def _ffmpeg(ton: bytes) -> dict[str, float]:
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", "pipe:0", "-af", "ebur128=framelog=verbose", "-f", "null", "-"],
                         input=ton, capture_output=True, check=True, timeout=120).stderr.decode()
    lang = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-v", "verbose", "-i", "pipe:0", "-af", "ebur128", "-f", "null", "-"],
                          input=ton, capture_output=True, check=True, timeout=120).stderr.decode()
    zeile = re.findall(r"M:\s*(-?[\d.]+|-inf|nan)\s+S:\s*(-?[\d.]+|-inf|nan)", lang)[-1]
    return {"integrated": float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1]), "momentary": float(zeile[0]), "short": float(zeile[1])}


def test_neustart_vergisst_alles_vorher(seite):  # noqa: F811
    """1 kHz auf nur einem Kanal: 0,5 Spitze sind −9 LUFS, nach dem Neustart ein Hundertstel davon −49."""
    o = seite(path="loudness").evaluate("run.neustart()")
    print("\n", o)
    assert o["vorher"]["integrated"] == pytest.approx(-9, abs=0.3) and o["erster"]["peak"] < 0.01
    assert o["nachher"]["integrated"] == pytest.approx(-49, abs=0.3) and o["nachher"]["peak"] < 0.01


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg fehlt")
@pytest.mark.parametrize("name", ["sinus", "tief", "rauschen", "wechselnd", "pausen", "links"])
def test_lautheit_wie_ffmpeg(seite, monkeypatch, name):  # noqa: F811
    ton, echt = _signal(name), motor._content
    monkeypatch.setattr(motor, "_content", lambda path: ("audio/wav", ton) if path == "/signal.wav" else echt(path))
    soll, p = _ffmpeg(ton), seite(path="loudness")
    fertig, laufend = p.evaluate("run.fertig('/signal.wav')"), p.evaluate("run.laufend('/signal.wav')")
    print("\n", name, "ffmpeg", soll, "fertig", fertig, "laufend", laufend)
    assert laufend["schritte"] == 140
    for ist in (fertig, laufend):
        for feld, grenze in (("integrated", 0.5), ("momentary", 0.5), ("short", 0.5)):
            if soll[feld] > -70:
                assert ist[feld] == pytest.approx(soll[feld], abs=grenze), feld
    assert laufend["integrated"] == pytest.approx(fertig["integrated"], abs=0.01)
