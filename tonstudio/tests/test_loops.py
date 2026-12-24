"""Audio-Loops auf Launchpad-Plätzen (``slots`` an der Audiospur): Format, Grenzen und Quellenprüfung (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import copy
import json

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
BEAT = "tonstudio/clips/beat.wav"
VOLL = {"source_rel": BEAT, "start_s": 0.25, "end_s": 8.25, "bars": 4, "gain_db": -6.0}
VORGABE = {"source_rel": BEAT, "start_s": 0.0, "end_s": None, "bars": 1, "gain_db": 0.0}


def _songs():
    from backend import songs
    return songs


def _mit(slots, **spur) -> dict:
    return {"tracks": [{"id": "a1", "kind": "audio", "slots": slots, **spur}]}


def _slots(slots) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(_mit(slots)).model_dump(mode="json")["tracks"][0].get("slots")


def test_schreiben_lesen_aendern_und_alter_stand(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _mit({"A": VOLL, "H": {"source_rel": BEAT, "bars": 1}}))
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["tracks"][0]["slots"] == {"A": VOLL, "H": VORGABE}
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1
    ohne = copy.deepcopy(gelesen)
    del ohne["tracks"][0]["slots"]
    assert "slots" not in S.save(PROJECT_ID, s["id"], ohne, expected_version=1)["tracks"][0]
    assert S.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)["tracks"] == s["tracks"]


def test_song_ohne_loops_bleibt_unveraendert(ws):
    S = _songs()
    spuren = [{"id": "a1", "kind": "audio", "clips": [{"id": "c", "source_rel": BEAT, "src_end": 1}]},
              {"id": "t1", "kind": "midi", "slots": {"A": "p1"}}]
    s = S.create(PROJECT_ID, {"tracks": spuren, "patterns": {"p1": {"length": 1920}}})
    assert "slots" not in s["tracks"][0] and s["tracks"][1]["slots"] == {"A": "p1"}
    leer = copy.deepcopy(s)
    leer["tracks"][0]["slots"] = {}
    s2 = S.save(PROJECT_ID, s["id"], leer, expected_version=1)
    assert json.dumps(s2) == json.dumps(s), "kein neuer Stand, Byte für Byte gleich"


@pytest.mark.parametrize("wert", [{"bars": 1}, {"bars": 256}, {"start_s": 0, "end_s": 0.001}, {"gain_db": -60}, {"gain_db": 24}])
def test_grenzwerte_gelten_noch(wert):
    loop = _slots({"A": VORGABE | wert})["A"]
    assert {k: loop[k] for k in wert} == wert


@pytest.mark.parametrize("wert", [
    {"bars": 0}, {"bars": 257}, {"bars": 1.5}, {"bars": None}, {"start_s": -0.1}, {"start_s": 1, "end_s": 1}, {"end_s": 0},
    {"start_s": 86_401}, {"end_s": 1e308}, {"gain_db": -60.1}, {"gain_db": 24.1}, {"source_rel": ""}, {"source_rel": "x" * 501},
    *({feld: wert} for feld in ("start_s", "end_s", "bars", "gain_db") for wert in (float("nan"), float("inf"), "laut"))], ids=str)
def test_falsche_werte_werden_abgelehnt(wert):
    with pytest.raises(ValidationError, match="slots"):
        _slots({"A": VORGABE | wert})


@pytest.mark.parametrize("slots", [None, [], [VORGABE], "A", {"I": VORGABE}, {"a": VORGABE}, {"": VORGABE}, {"A": None}, {"A": "p1"},
                                   {"A": {"source_rel": BEAT}}])
def test_falsche_form_wird_abgelehnt(slots):
    with pytest.raises(ValidationError, match="slots"):
        _slots(slots)


def test_midispur_nimmt_keinen_loop():
    from backend.song_model import SongIn
    with pytest.raises(ValidationError, match="slots"):
        SongIn.model_validate({"tracks": [{"id": "t", "kind": "midi", "slots": {"A": VORGABE}}]})


@pytest.mark.parametrize("quelle,code", [
    ("../x.wav", "source_outside_project"), ("/etc/x.wav", "source_outside_project"), ("a\0.wav", "source_outside_project"),
    (f"../{OTHER_PROJECT_ID}/tonstudio/clips/a.wav", "source_outside_project"), ("", "source_outside_project"),
    ("tonstudio/songs/song.json", "source_not_audio"), ("generated/A.WAV", None), (BEAT, None)])
def test_quelle_beim_anlegen_und_speichern(client, auth_headers, quelle, code):
    sid = client.post(f"{P}/songs", json={"title": "a"}, headers=auth_headers).json()["id"]
    body = {"title": "a", "expected_version": 1, **_mit({"A": VORGABE, "B": VORGABE | {"source_rel": quelle}})}
    for r in (client.put(f"{P}/songs/{sid}", json=body, headers=auth_headers),
              client.post(f"{P}/songs", json=body, headers=auth_headers)):
        if code is None:
            assert r.status_code == 200, r.text
        else:
            assert r.status_code == 400 and r.json()["detail"]["code"] == code


def test_zu_viele_plaetze_kosten_keine_pfadpruefung(client, auth_headers, monkeypatch):
    from backend import storage
    geprueft = []
    monkeypatch.setattr(storage, "safe_under", lambda *a: geprueft.append(a))
    r = client.post(f"{P}/songs", json=_mit({str(i): VORGABE for i in range(513)}), headers=auth_headers)
    assert r.status_code == 422 and "Zu viele Plätze: 513 (höchstens 512)" in r.json()["detail"]["params"]["message"]
    assert geprueft == []


def test_alle_spuren_voll_belegt():
    from backend.song_model import SongIn
    SongIn.model_validate({"tracks": [{"id": f"a{i}", "kind": "audio", "slots": {s: VORGABE for s in "ABCDEFGH"}} for i in range(64)]})


def test_geloeschte_datei_haelt_den_song_nicht_auf(client, auth_headers, ws):
    from backend import storage
    rel = f"tonstudio/clips/{storage.new_id()}.wav"
    storage.clips_dir(PROJECT_ID)
    (ws / rel).write_bytes(b"x")
    s = client.post(f"{P}/songs", json=_mit({"A": VORGABE | {"source_rel": rel}}), headers=auth_headers).json()
    assert client.post(f"{P}/library/delete", json={"source_rel": rel}, headers=auth_headers).status_code == 200
    r = client.put(f"{P}/songs/{s['id']}", json={**s, "title": "neu", "expected_version": 1}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["tracks"] == s["tracks"]
