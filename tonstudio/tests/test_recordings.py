"""K2, Server: Aufnahmen vom Mikrofon in Stücken annehmen, wertgleich ablegen, in der Bibliothek führen. Alle Klänge rechnet der Test selbst.
Grenzen und Verfall: test_recordings_limits.py, Verknüpfungen: test_recordings_links.py, Sperre: test_recordings_lyria.py."""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

import pytest
from test_exports import P, TEIL, code, kleine_stuecke, probe, roh, teile  # noqa: F401 - Fixture

from conftest import MOD_PREFIX, OTHER_PROJECT_ID

R = f"{P}/recordings"


def ton(sekunden: float = 0.5, kanaele: int = 1, rate: int = 48000) -> bytes:
    """s24le, jeder Kanal mit eigener Tonhöhe"""
    return b"".join(round(4e6 * math.sin(2 * math.pi * 440 * (k + 1) * i / rate)).to_bytes(3, "little", signed=True)
                    for i in range(round(sekunden * rate)) for k in range(kanaele))


def beginnen(client, kopf, pcm: bytes = b"", kanaele=1, rate=48000, basis=R, **mehr):
    body = {"name": "Gesang", "channels": kanaele, "sample_rate": rate, "frames": len(pcm) // (3 * kanaele), **mehr}
    return client.post(basis, json=body, headers=kopf)


def stueck(client, kopf, x, n, daten: bytes, basis=R):
    return client.put(f"{basis}/{x}/parts/{n}", content=daten, headers=kopf)


def hochgeladen(client, kopf, pcm, **mehr) -> str:
    r = beginnen(client, kopf, pcm, **mehr)
    assert r.status_code == 200 and r.json()["part_bytes"] == TEIL, r.text
    x = r.json()["recording_id"]
    for n, daten in enumerate(teile(pcm)):
        r = stueck(client, kopf, x, n, daten)
        assert r.status_code == 200 and r.json() == {"received_bytes": min(len(pcm), (n + 1) * TEIL)}, r.text
    return x


def fertig(client, kopf, x, basis=R):
    return client.post(f"{basis}/{x}/finish", headers=kopf)


def aufnahme(client, kopf, pcm=None, **mehr) -> dict:
    r = fertig(client, kopf, hochgeladen(client, kopf, ton() if pcm is None else pcm, **mehr))
    assert r.status_code == 200, r.text
    return r.json()


def bibliothek(client, kopf) -> list[dict]:
    return client.get(f"{P}/library", headers=kopf).json()


def ordner(ws) -> Path:
    return ws / "tonstudio" / "recordings"


@pytest.mark.parametrize(("kanaele", "rate"), [(1, 8000), (1, 44100), (2, 48000), (2, 88200), (1, 96000), (1, 47999)])
def test_kommt_wertgleich_als_flac_zurueck(client, auth_headers, tmp_path, ws, kanaele, rate):
    pcm = ton(0.5, kanaele, rate)
    a = aufnahme(client, auth_headers, pcm, kanaele=kanaele, rate=rate)
    assert set(a) == {"source_rel", "name", "duration"} and a["name"] == "Gesang" and a["duration"] == pytest.approx(0.5, abs=1e-3)
    assert re.fullmatch(r"tonstudio/recordings/[a-f0-9]{32}\.flac", a["source_rel"])
    r = client.get(f"{P}/file", params={"rel": a["source_rel"]}, headers=auth_headers)
    assert r.status_code == 200 and r.headers["content-type"] in ("audio/flac", "audio/x-flac")
    datei = tmp_path / "x.flac"
    datei.write_bytes(r.content)
    info = probe(datei)
    assert (info["codec_name"], info["channels"], int(info["sample_rate"]), int(info["bits_per_raw_sample"])) == ("flac", kanaele, rate, 24)
    assert roh(datei) == pcm
    assert sorted(p.name for p in ordner(ws).iterdir()) == sorted([Path(a["source_rel"]).name, f"{Path(a['source_rel']).stem}.json", "unfinished"])
    assert not list((ordner(ws) / "unfinished").iterdir()), "die Rohdaten sind weg"


def test_bibliothek_benennen_abspielen_loeschen(client, auth_headers, ws):
    a, b = aufnahme(client, auth_headers, name="  Zweite\n\x00Stimme\u202e "), aufnahme(client, auth_headers, ton(0.25), name="")
    assert (a["name"], b["name"]) == ("Zweite Stimme", "Aufnahme")
    eintrag = {i["source_rel"]: i for i in bibliothek(client, auth_headers)}[a["source_rel"]]
    assert (eintrag["origin"], eintrag["group"], eintrag["name"], eintrag["named"], eintrag["duration"]) == ("recording", "tonstudio", "Zweite Stimme", True, 0.5)
    assert eintrag["size_bytes"] == (ws / a["source_rel"]).stat().st_size and eintrag["created_at"].endswith("Z")
    assert client.post(f"{P}/library/label", json={"source_rel": a["source_rel"], "name": "Refrain"}, headers=auth_headers).status_code == 200
    assert {i["name"] for i in bibliothek(client, auth_headers)} == {"Refrain", "Aufnahme"}
    token = auth_headers["Authorization"].split()[1]
    assert client.get(f"{P}/file", params={"rel": a["source_rel"], "token": token}, headers={"Range": "bytes=0-3"}).content == b"fLaC"
    weg = lambda: client.post(f"{P}/library/delete", json={"source_rel": a["source_rel"]}, headers=auth_headers)  # noqa: E731
    assert weg().json() == {"ok": True} and code(weg()) == (404, "clip_not_found")
    assert [i["source_rel"] for i in bibliothek(client, auth_headers)] == [b["source_rel"]]
    assert not list(ordner(ws).glob(f"{Path(a['source_rel']).stem}*"))


def test_gleicher_inhalt_im_projekt_verdeckt_die_herkunft_nicht(client, auth_headers, ws):
    a = aufnahme(client, auth_headers)
    kopie = ws / "media" / "audio" / "kopie.flac"
    kopie.parent.mkdir(parents=True, exist_ok=True)
    kopie.write_bytes((ws / a["source_rel"]).read_bytes())
    clip = client.post(f"{P}/library/upload", files={"file": ("a.flac", kopie.read_bytes(), "audio/flac")}, headers=auth_headers).json()
    [eintrag] = bibliothek(client, auth_headers)
    assert eintrag["origin"] == "recording" and sorted(eintrag["copies"]) == sorted(["media/audio/kopie.flac", clip["source_rel"]])


def test_ohne_begleitdatei_bleibt_die_herkunft(client, auth_headers, ws):
    a = aufnahme(client, auth_headers)
    (ws / a["source_rel"]).with_suffix(".json").write_text(json.dumps({"origin": "template", "name": "x"}))
    [eintrag] = bibliothek(client, auth_headers)
    assert eintrag["origin"] == "recording" and eintrag["name"] == Path(a["source_rel"]).name and eintrag["duration"] is None


def test_reihenfolge_wiederholung_und_fehlendes(client, auth_headers, ws):
    pcm = ton(0.9)          # drei Stücke, das letzte ist kürzer
    t, x = teile(pcm), beginnen(client, auth_headers, pcm).json()["recording_id"]
    assert len(t) == 3 and len(t[2]) < TEIL
    r = stueck(client, auth_headers, x, 1, t[1])
    assert code(r) == (409, "part_order") and r.json()["detail"]["params"]["next_part"] == 0
    assert code(stueck(client, auth_headers, x, 0, t[0] + b"x")) == (413, "part_too_large") and code(stueck(client, auth_headers, x, 0, t[0][:-1])) == (422, "part_too_small")
    for _ in range(2):
        assert stueck(client, auth_headers, x, 0, t[0]).json() == {"received_bytes": TEIL}
    assert stueck(client, auth_headers, x, 1, t[1]).status_code == 200
    assert stueck(client, auth_headers, x, 0, bytes(TEIL)).json() == {"received_bytes": 2 * TEIL}, "ein altes Stück ändert nichts"
    r = fertig(client, auth_headers, x)
    assert code(r) == (409, "parts_missing") and r.json()["detail"]["params"]["next_part"] == 2
    assert code(stueck(client, auth_headers, x, 3, t[0])) == (422, "part_unknown") and bibliothek(client, auth_headers) == []
    assert stueck(client, auth_headers, x, 2, t[2]).json() == {"received_bytes": len(pcm)}
    a, b = (fertig(client, auth_headers, x) for _ in range(2))
    assert a.status_code == 200 and a.json() == b.json(), "nach einem Verbindungsabriss dieselbe Antwort"
    assert roh(ws / a.json()["source_rel"]) == pcm and len(bibliothek(client, auth_headers)) == 1
    assert code(stueck(client, auth_headers, x, 0, t[0])) == (404, "recording_not_found")


def test_abbrechen(client, auth_headers, ws):
    x = hochgeladen(client, auth_headers, ton())
    assert client.delete(f"{R}/{x}", headers=auth_headers).json() == {"ok": True} and not list((ordner(ws) / "unfinished").iterdir())
    for r in (client.delete(f"{R}/{x}", headers=auth_headers), fertig(client, auth_headers, x), stueck(client, auth_headers, x, 0, b"x")):
        assert code(r) == (404, "recording_not_found")
    y = hochgeladen(client, auth_headers, ton())
    fertig(client, auth_headers, y)          # Die Antwort kam nicht an, der Browser bricht ab.
    assert client.delete(f"{R}/{y}", headers=auth_headers).status_code == 200 and bibliothek(client, auth_headers) == []


def test_fremde_nutzer_und_ohne_anmeldung(client, auth_headers, other_headers):
    pcm = ton()
    a, offen = aufnahme(client, auth_headers, pcm), beginnen(client, auth_headers, pcm).json()["recording_id"]
    eigenes = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/recordings"
    for basis, soll in ((R, "project_not_found"), (eigenes, "recording_not_found")):
        for x in (offen, Path(a["source_rel"]).stem):
            for r in (stueck(client, other_headers, x, 0, pcm[:TEIL], basis), fertig(client, other_headers, x, basis), client.delete(f"{basis}/{x}", headers=other_headers)):
                assert code(r) == (404, soll)
    assert code(beginnen(client, other_headers, pcm)) == (404, "project_not_found")
    assert client.get(f"{P}/file", params={"rel": a["source_rel"]}, headers=other_headers).status_code == 404
    for r in (beginnen(client, {}, pcm), stueck(client, {}, offen, 0, pcm[:TEIL]), fertig(client, {}, offen), client.delete(f"{R}/{offen}")):
        assert r.status_code == 401
    assert len(bibliothek(client, auth_headers)) == 1


@pytest.mark.parametrize("x", ["unfinished", "a" * 31, "A" * 32, "%2e%2e", "..%2f..%2flabels.json", "a" * 32, "ä" * 32])
def test_kaputte_kennungen(client, auth_headers, x):
    aufnahme(client, auth_headers)
    for r in (stueck(client, auth_headers, x, 0, b"x"), fertig(client, auth_headers, x), client.delete(f"{R}/{x}", headers=auth_headers)):
        assert r.status_code in (404, 405), r.text
    assert len(bibliothek(client, auth_headers)) == 1
