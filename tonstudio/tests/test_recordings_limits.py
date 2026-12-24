"""K2, Server: Grenzen, Platz, Verfall und gescheiterte Umwandlung der Aufnahmen."""
from __future__ import annotations

import json
import os
import random
import re
import time
from collections import namedtuple
from pathlib import Path

import pytest
from test_exports import code, kleine_stuecke, roh  # noqa: F401 - Fixture
from test_recordings import R, aufnahme, beginnen, bibliothek, fertig, hochgeladen, ordner, stueck, ton

from conftest import PROJECT_ID

ECHT = 16 * 1024 * 1024


@pytest.mark.parametrize("falsch", [
    {"channels": 0}, {"channels": 3}, {"sample_rate": 7999}, {"sample_rate": 96001}, {"sample_rate": 44100.5}, {"frames": 0}, {"frames": -1}, {"name": "x" * 201}], ids=str)
def test_unbekannte_angaben(client, auth_headers, falsch):
    assert beginnen(client, auth_headers, ton(0.1), **falsch).status_code == 422


@pytest.mark.parametrize(("kanaele", "rate", "hoechstens", "fehler", "sekunden"), [
    (1, 8000, 320 * 8000, "recording_too_long", 320), (1, 48000, 320 * 48000, "recording_too_long", 320),
    (2, 48000, 8_000_000, "recording_too_large", 166), (2, 44100, 8_000_000, "recording_too_large", 181), (1, 96000, 16_000_000, "recording_too_large", 166)])
def test_beide_grenzen_auf_den_wert_genau(client, auth_headers, kanaele, rate, hoechstens, fehler, sekunden):
    assert beginnen(client, auth_headers, kanaele=kanaele, rate=rate, frames=hoechstens).status_code == 200
    r = beginnen(client, auth_headers, kanaele=kanaele, rate=rate, frames=hoechstens + 1)
    assert code(r) == (422, fehler) and r.json()["detail"]["params"]["max_seconds"] == sekunden


def test_grenzen_stehen_im_frontend_genauso():
    from backend import recording_parts
    text = (Path(__file__).parents[1] / "frontend" / "core" / "recording.ts").read_text()
    werte = {n: int(v.replace("_", "")) for n, v in re.findall(r"export const (\w+) = ([\d_]+)\n", text)}
    assert werte == {"MAX_RECORDING_S": recording_parts.MAX_SECONDS, "MAX_RECORDING_BYTES": recording_parts.MAX_BYTES}


@pytest.mark.parametrize("kanaele", [1, 2])
def test_groesste_aufnahme_in_echten_stuecken(client, auth_headers, monkeypatch, ws, kanaele):
    """48 MB Rauschen, das sich nicht packen lässt: Die fertige Datei bleibt unter der Schätzung und unter dem, was der Browser abspielt."""
    from backend import export_parts, exports, recording_parts
    for modul in (exports, export_parts):
        monkeypatch.setattr(modul, "PART_BYTES", ECHT)
    pcm, rate = random.Random(1).randbytes(recording_parts.MAX_BYTES), 50000 if kanaele == 1 else 48000
    r = beginnen(client, auth_headers, pcm, kanaele, rate).json()
    assert r["part_bytes"] == ECHT
    for n in range(3):
        assert stueck(client, auth_headers, r["recording_id"], n, pcm[n * ECHT:(n + 1) * ECHT]).status_code == 200
    a = fertig(client, auth_headers, r["recording_id"]).json()
    order = recording_parts.RecordingOrder(channels=kanaele, sample_rate=rate, frames=len(pcm) // (3 * kanaele), created_by="x", started=0)
    datei = ws / a["source_rel"]
    print("\n", kanaele, "Kanäle:", len(pcm), "→", datei.stat().st_size)
    assert datei.stat().st_size <= min(order.out_bytes, 50 * 1024 * 1024) and roh(datei) == pcm


def test_vergroesserte_bestellung_gilt_nicht(client, auth_headers, ws):
    x = beginnen(client, auth_headers, ton()).json()["recording_id"]
    bestellung = ordner(ws) / "unfinished" / x / "order.json"
    bestellung.write_text(json.dumps({**json.loads(bestellung.read_text()), "frames": 10 ** 9}))
    assert code(stueck(client, auth_headers, x, 0, b"x")) == (404, "recording_not_found")


def test_vier_angefangene_je_nutzer(client, auth_headers):
    ids = {beginnen(client, auth_headers, ton(0.1)).json()["recording_id"] for _ in range(4)}
    r = beginnen(client, auth_headers, ton(0.1))
    assert code(r) == (409, "recordings_open") and set(r.json()["detail"]["params"]["recording_ids"]) == ids
    client.delete(f"{R}/{ids.pop()}", headers=auth_headers)
    assert beginnen(client, auth_headers, ton(0.1)).status_code == 200


def test_weiterfuehren_darf_nur_wer_begonnen_hat(client, auth_headers):
    from backend import exports, recording_parts
    x = beginnen(client, auth_headers, ton(0.1)).json()["recording_id"]
    with pytest.raises(exports.ExportError) as e:
        recording_parts.RecordingGoal(PROJECT_ID, x, "kollegin").open()
    assert e.value.code == "recording_not_found"
    order = recording_parts.RecordingGoal(PROJECT_ID, x, "testuser").open()[1]
    for _ in range(4):
        recording_parts.begin(PROJECT_ID, order.model_copy(update={"created_by": "kollegin"}))          # ihre zählen eigen


def test_volle_ablage(client, auth_headers, monkeypatch):
    from backend import recording_parts
    a = aufnahme(client, auth_headers)
    assert (recording_parts.MAX_STORED, recording_parts.MAX_STORED_BYTES) == (500, 20_000_000_000)
    offen = beginnen(client, auth_headers, ton()).json()["recording_id"]
    monkeypatch.setattr(recording_parts, "MAX_STORED", 2)
    r = beginnen(client, auth_headers, ton())
    assert code(r) == (409, "recordings_full") and "20,0 GB" in r.json()["detail"]["params"]["message"], "Angefangene zählen mit"
    client.delete(f"{R}/{offen}", headers=auth_headers)
    assert beginnen(client, auth_headers, ton()).status_code == 200
    monkeypatch.setattr(recording_parts, "MAX_STORED", 500)
    monkeypatch.setattr(recording_parts, "MAX_STORED_BYTES", 200_000)
    assert code(beginnen(client, auth_headers, ton())) == (409, "recordings_full") and bibliothek(client, auth_headers)[0]["source_rel"] == a["source_rel"]


def test_zu_wenig_platz_auf_der_platte(client, auth_headers, monkeypatch):
    from backend import exports, recording_parts
    order = recording_parts.RecordingOrder(channels=1, sample_rate=48000, frames=4800, created_by="x", started=0)
    assert exports.KEEP_FREE_BYTES == 2_000_000_000
    monkeypatch.setattr(recording_parts.shutil, "disk_usage", lambda _: namedtuple("U", "free")(exports.KEEP_FREE_BYTES + order.peak_bytes))
    assert beginnen(client, auth_headers, ton(0.1)).status_code == 200
    assert code(beginnen(client, auth_headers, ton(0.1))) == (507, "disk_full"), "die erste hat ihren Platz schon vergeben"


@pytest.mark.parametrize("wodurch", ["bibliothek", "neue aufnahme"])
def test_angefangenes_verfaellt_nach_zwei_stunden(client, auth_headers, ws, wodurch):
    from backend import exports
    x, bleibt = hochgeladen(client, auth_headers, ton(0.1)), aufnahme(client, auth_headers)
    offen = ordner(ws) / "unfinished" / x
    (ordner(ws) / f"{x}.json").write_text("{}")          # Absturz beim Fertigstellen: Begleitdatei ohne Klang

    def altern(sekunden, stueck=None):
        """``stueck``: So lange ist das letzte Stück her, ohne Angabe wie der Beginn"""
        order = json.loads((offen / "order.json").read_text())
        (offen / "order.json").write_text(json.dumps({**order, "started": time.time() - sekunden}))
        os.utime(offen / "raw.pcm", (time.time() - (stueck or sekunden),) * 2)

    def anstossen():
        (client.get(f"{R.removesuffix('/recordings')}/library", headers=auth_headers) if wodurch == "bibliothek" else beginnen(client, auth_headers, ton(0.1)))
    altern(7100)
    anstossen()
    assert offen.is_dir()
    altern(4 * 3600, 60)
    anstossen()
    assert offen.is_dir(), "solange Stücke kommen, bleibt sie"
    altern(7300)
    exports.busy.add(x)
    try:
        anstossen()
        assert offen.is_dir(), "wird gerade umgewandelt"
    finally:
        exports.busy.clear()
    assert code(fertig(client, auth_headers, x)) == (404, "recording_not_found")
    anstossen()
    assert not offen.exists() and not (ordner(ws) / f"{x}.json").exists() and (ws / bleibt["source_rel"]).is_file()


def test_umwandlung_scheitert_dann_noch_einmal(client, auth_headers, monkeypatch):
    from backend import export_convert, exports
    x, echt = hochgeladen(client, auth_headers, ton()), export_convert.run

    async def kaputt(*args, **mehr):
        return 1, b""
    monkeypatch.setattr(export_convert, "run", kaputt)
    assert code(fertig(client, auth_headers, x)) == (500, "export_failed") and bibliothek(client, auth_headers) == [] and not exports.busy
    monkeypatch.setattr(export_convert, "run", echt)
    assert fertig(client, auth_headers, x).status_code == 200


def test_waehrend_der_umwandlung_abgebrochen(client, auth_headers, monkeypatch, ws):
    from backend import export_convert, exports, recording_parts
    x, echt = hochgeladen(client, auth_headers, ton()), export_convert.run

    async def dazwischen(*args, **mehr):
        out = await echt(*args, **mehr)
        recording_parts.delete(PROJECT_ID, x)
        return out
    monkeypatch.setattr(export_convert, "run", dazwischen)
    assert code(fertig(client, auth_headers, x)) == (404, "recording_not_found")
    assert bibliothek(client, auth_headers) == [] and not exports.busy and [p.name for p in ordner(ws).iterdir()] == ["unfinished"]
