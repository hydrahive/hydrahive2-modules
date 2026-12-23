"""Originale importierter MIDI-Dateien ablegen (SPEC-STUDIO.md §4, B3). Die Dateien entstehen hier im Test."""
from __future__ import annotations

import hashlib
import json
import struct

import pytest

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
SPUR = bytes([0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xFF, 0x2F, 0])


def _chunk(data: bytes = SPUR, name: bytes = b"MTrk") -> bytes:
    return name + struct.pack(">I", len(data)) + data


def _midi(typ: int = 1, spuren: int = 1, ppq: int = 480, rest: bytes | None = None) -> bytes:
    return b"MThd" + struct.pack(">IHHH", 6, typ, spuren, ppq) + (_chunk() * spuren if rest is None else rest)


GUT = _midi(spuren=2)


def _upload(client, headers, data: bytes = GUT, name: str = "Mein Lied.mid"):
    return client.post(f"{P}/scores", files={"file": (name, data, "audio/midi")}, headers=headers)


def _dateien(ws) -> list[str]:
    d = ws / "tonstudio" / "scores"
    return sorted(p.name for p in d.iterdir()) if d.is_dir() else []


def test_ablegen_auflisten_ausliefern(client, auth_headers, ws):
    r = _upload(client, auth_headers)
    assert r.status_code == 200, r.text
    score = r.json()
    sid = score["id"]
    assert score["name"] == "Mein Lied.mid" and score["size_bytes"] == len(GUT) and score["created_by"] == "testuser"
    assert score["sha256"] == hashlib.sha256(GUT).hexdigest()
    assert score["source_rel"] == f"tonstudio/scores/{sid}.mid"
    assert (ws / score["source_rel"]).read_bytes() == GUT
    meta = json.loads((ws / "tonstudio" / "scores" / f"{sid}.json").read_text("utf-8"))
    assert set(meta) == {"name", "size_bytes", "sha256", "created_at", "created_by"}
    assert client.get(f"{P}/scores", headers=auth_headers).json() == [score]

    r = client.get(f"{P}/scores/{sid}", headers=auth_headers)
    assert r.status_code == 200 and r.content == GUT and r.headers["content-type"] == "audio/midi"
    assert r.headers["content-disposition"].startswith("attachment")


@pytest.mark.parametrize("name,anzeige", [
    ("../../../etc/boese.kar", "boese.kar"), ("C:\\Musik\\Lied.MIDI", "Lied.MIDI"), ("ohne-endung", "ohne-endung")])
def test_dateiname_wird_nie_zum_pfad(client, auth_headers, ws, name, anzeige):
    r = _upload(client, auth_headers, name=name)
    assert r.status_code == 200 and r.json()["name"] == anzeige
    assert _dateien(ws) == [f"{r.json()['id']}.json", f"{r.json()['id']}.mid"]


@pytest.mark.parametrize("data", [
    pytest.param(b"", id="leer"),
    pytest.param(b"<html>MThd</html>", id="html"),
    pytest.param(GUT[:12], id="kopf-abgeschnitten"),
    pytest.param(GUT[:-3], id="abgeschnitten"),
    pytest.param(_midi(typ=2), id="typ-2"),
    pytest.param(_midi(typ=7), id="typ-7"),
    pytest.param(_midi(ppq=0), id="aufloesung-0"),
    pytest.param(_midi(ppq=0xE728), id="smpte"),
    pytest.param(_midi(spuren=0), id="ohne-spuren"),
    pytest.param(_midi(spuren=3, rest=_chunk()), id="spuren-fehlen"),
    pytest.param(_midi(rest=_chunk(name=b"junk")), id="keine-spur"),
    pytest.param(_midi(rest=b"MTrk\xff\xff\xff\xff"), id="riesige-laenge"),
])
def test_kaputte_dateien_werden_abgelehnt(client, auth_headers, ws, data):
    r = _upload(client, auth_headers, data=data)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "score_rejected"
    assert r.json()["detail"]["params"]["message"]
    assert _dateien(ws) == [], "nichts darf liegen bleiben"


def test_groesse_genau_am_limit_ok_eins_darueber_abgelehnt(client, auth_headers, ws, monkeypatch):
    from backend import scores
    assert scores.MAX_BYTES == 10 * 1024 * 1024
    monkeypatch.setattr(scores, "MAX_BYTES", len(GUT))
    assert _upload(client, auth_headers).status_code == 200
    monkeypatch.setattr(scores, "MAX_BYTES", len(GUT) - 1)
    r = _upload(client, auth_headers)
    assert r.status_code == 413 and r.json()["detail"]["code"] == "score_rejected"
    assert len(_dateien(ws)) == 2


def test_nur_fuer_projektmitglieder(client, auth_headers, other_headers, ws):
    sid = _upload(client, auth_headers).json()["id"]
    assert _upload(client, other_headers).status_code == 404
    assert _upload(client, {}).status_code == 401
    for url in (f"{P}/scores", f"{P}/scores/{sid}"):
        assert client.get(url).status_code == 401
        assert client.get(url, headers=other_headers).json()["detail"]["code"] == "project_not_found"
    r = client.get(f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/scores/{sid}", headers=other_headers)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "score_not_found"
    assert len(_dateien(ws)) == 2


def test_original_ist_unveraenderlich(client, auth_headers):
    sid = _upload(client, auth_headers).json()["id"]
    for methode in ("PUT", "PATCH", "DELETE", "POST"):
        assert client.request(methode, f"{P}/scores/{sid}", headers=auth_headers).status_code == 405


def test_song_merkt_sich_herkunft_und_texte(client, auth_headers):
    score = {"ref": _upload(client, auth_headers).json()["source_rel"], "format": "midi", "file_name": "Mein Lied.mid",
             "copyright": "© Test", "texts": [[0, "lyric", "La"]]}
    song = client.post(f"{P}/songs", json={"title": "x", "score": score}, headers=auth_headers).json()
    assert client.get(f"{P}/songs/{song['id']}", headers=auth_headers).json()["score"] == score


@pytest.mark.parametrize("grenze", [{"max_files": 2}, {"max_total": 2 * len(GUT)}], ids=["anzahl", "groesse"])
def test_ablage_ist_begrenzt(client, auth_headers, ws, monkeypatch, grenze):
    """Originale lassen sich nicht löschen. Ohne Grenze füllt eine Schleife die Platte."""
    from dataclasses import replace

    from backend import scores
    monkeypatch.setattr(scores, "_store", replace(scores._store, **grenze))
    assert [_upload(client, auth_headers).status_code for _ in range(2)] == [200, 200]
    vorher = _dateien(ws)
    r = _upload(client, auth_headers)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "score_rejected"
    assert "voll" in r.json()["detail"]["params"]["message"]
    assert _dateien(ws) == vorher
