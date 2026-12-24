"""Eigene Samples je Tonhöhe (``pads`` an der MIDI-Spur): Format, Grenzen und Quellenprüfung (SPEC-STUDIO.md §4, §6.5)."""
from __future__ import annotations

import copy
import json
import time

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
KICK = "tonstudio/clips/kick.wav"
VOLL = {"source_rel": KICK, "start_s": 0.25, "end_s": 1.5, "tune": -2.5, "gain_db": -6.0, "pan": 0.5, "choke": 3}
VORGABE = {"source_rel": KICK, "start_s": 0.0, "end_s": None, "tune": 0.0, "gain_db": 0.0, "pan": 0.0, "choke": 0}


def _songs():
    from backend import songs
    return songs


def _mit(pads, **spur) -> dict:
    return {"tracks": [{"id": "t1", "kind": "midi", "pads": pads, **spur}]}


def _pads(pads) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(_mit(pads)).model_dump(mode="json")["tracks"][0].get("pads")


def test_schreiben_und_lesen(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _mit({"36": VOLL, "42": {"source_rel": KICK}}, frozen=True))
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["tracks"][0]["pads"] == {"36": VOLL, "42": VORGABE}
    assert gelesen["tracks"][0]["frozen"] is True
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1
    lauter = copy.deepcopy(gelesen)
    lauter["tracks"][0]["pads"]["36"]["gain_db"] = 3
    assert S.save(PROJECT_ID, s["id"], lauter, expected_version=1)["version"] == 2
    ohne = copy.deepcopy(lauter)
    del ohne["tracks"][0]["pads"]
    assert "pads" not in S.save(PROJECT_ID, s["id"], ohne, expected_version=2)["tracks"][0]
    alt = S.restore_version(PROJECT_ID, s["id"], 1, expected_version=3)
    assert alt["tracks"] == s["tracks"], "ein alter Stand bringt seine Pads zurück"


def test_song_ohne_pads_bleibt_unveraendert(ws):
    S = _songs()
    s = S.create(PROJECT_ID, {"tracks": [{"id": "t1", "kind": "midi"}]})
    assert "pads" not in s["tracks"][0]
    leer = copy.deepcopy(s)
    leer["tracks"][0]["pads"] = {}
    s2 = S.save(PROJECT_ID, s["id"], leer, expected_version=1)
    assert s2["version"] == 1 and "pads" not in s2["tracks"][0]


@pytest.mark.parametrize("wert", [
    {"start_s": 0, "end_s": 0.001}, {"tune": -24}, {"tune": 24}, {"tune": 0.37}, {"gain_db": -60}, {"gain_db": 24},
    {"pan": -1}, {"pan": 1}, {"choke": 0}, {"choke": 8}, {"source_rel": "x" * 496 + ".wav"}])
def test_grenzwerte_gelten_noch(wert):
    pad = _pads({"0": VORGABE | wert, "127": VORGABE})["0"]
    assert {k: pad[k] for k in wert} == wert


@pytest.mark.parametrize("wert", [
    {"start_s": -0.1}, {"start_s": 1, "end_s": 1}, {"start_s": 2, "end_s": 1}, {"end_s": 0}, {"end_s": -1}, {"start_s": None},
    {"tune": -24.1}, {"tune": 24.1}, {"gain_db": -60.1}, {"gain_db": 24.1}, {"pan": -1.1}, {"pan": 1.1},
    {"choke": -1}, {"choke": 9}, {"choke": 1.5}, {"source_rel": ""}, {"source_rel": None}, {"source_rel": "x" * 501},
    *({feld: wert} for feld in ("start_s", "end_s", "tune", "gain_db", "pan", "choke")
      for wert in (float("nan"), float("inf"), float("-inf"), "laut"))], ids=str)
def test_falsche_werte_werden_abgelehnt(wert):
    with pytest.raises(ValidationError, match="pads"):
        _pads({"36": VORGABE | wert})


@pytest.mark.parametrize("name", ["128", "-1", "036", "00", "", "36 ", "36\n", "1.5", "٣", "kick"])
def test_falsche_tonhoehe_wird_abgelehnt(name):
    with pytest.raises(ValidationError, match="pads"):
        _pads({name: VORGABE})


@pytest.mark.parametrize("pads", [None, [], [VORGABE], "36", True, {"36": None}, {"36": KICK}, {"36": [VORGABE]}])
def test_falsche_form_wird_abgelehnt(pads):
    with pytest.raises(ValidationError, match="pads"):
        _pads(pads)


def test_audiospur_kennt_keine_pads():
    from backend.song_model import SongIn
    song = SongIn.model_validate({"tracks": [{"id": "a", "kind": "audio", "pads": {"36": VORGABE}}]})
    assert "pads" not in song.model_dump(mode="json")["tracks"][0]


def test_viele_kaputte_pads_brechen_frueh_ab(client, auth_headers, monkeypatch):
    from backend import storage
    from backend.song_model import SongIn
    for pads in ({str(i): {"tune": "x", "pan": "x", "choke": "x"} for i in range(128)},
                 {f"x{i}": VORGABE for i in range(8_000)}, {str(i): 0 for i in range(8_000)}):
        with pytest.raises(ValidationError) as e:
            SongIn.model_validate(_mit(pads))
        assert e.value.error_count() <= 12
    # Über der Grenze: abgelehnt, bevor auch nur ein Pfad geprüft wird
    geprueft = []
    monkeypatch.setattr(storage, "safe_under", lambda *a: geprueft.append(a))
    r = client.post(f"{P}/songs", json=_mit({str(i): {} for i in range(8_193)}), headers=auth_headers)
    assert r.status_code == 422 and "Zu viele Pads: 8.193 (höchstens 8.192)" in r.json()["detail"]["params"]["message"]
    assert geprueft == []
    # ``tracks`` als Wörterbuch zählt niemand, also darf es auch keine Pfadprüfungen auslösen
    r = client.post(f"{P}/songs", json={"tracks": {"a": _mit({str(i): VORGABE for i in range(9_000)})["tracks"][0]}}, headers=auth_headers)
    assert r.status_code == 422 and geprueft == []


def test_alle_spuren_voll_belegt():
    from backend.song_model import SongIn
    voll = {str(i): VORGABE for i in range(128)}
    SongIn.model_validate({"tracks": [{"id": f"t{i}", "kind": "midi", "pads": voll} for i in range(64)]})


@pytest.mark.parametrize("quelle,code", [
    ("../../../etc/passwd", "source_outside_project"), ("../x.wav", "source_outside_project"),
    ("generated/../../x.wav", "source_outside_project"), ("/etc/x.wav", "source_outside_project"),
    (f"../{OTHER_PROJECT_ID}/tonstudio/clips/a.wav", "source_outside_project"), ("a\0.wav", "source_outside_project"),
    ("", "source_outside_project"), ("tonstudio/songs/song.json", "source_not_audio"), ("generated/wav", "source_not_audio"),
    ("generated/a.wav.txt", "source_not_audio"), ("generated/a.wav/", None), ("generated/A.WAV", None), (KICK, None)])
def test_quelle_beim_anlegen_und_speichern(client, auth_headers, quelle, code):
    sid = client.post(f"{P}/songs", json={"title": "a"}, headers=auth_headers).json()["id"]
    # Das kaputte Pad steht hinten: Jedes wird geprüft, nicht nur das erste
    body = {"title": "a", "expected_version": 1, **_mit({"36": VORGABE, "38": VORGABE | {"source_rel": quelle}})}
    for r in (client.put(f"{P}/songs/{sid}", json=body, headers=auth_headers),
              client.post(f"{P}/songs", json=body, headers=auth_headers)):
        if code is None:
            assert r.status_code == 200, r.text
        else:
            assert r.status_code == 400 and r.json()["detail"]["code"] == code


def test_viele_tiefe_quellen_kosten_keine_zeit(client, auth_headers, monkeypatch):
    """64 Spuren mit je 128 Pads: gleiche Quellen prüft der Server einmal, zu tiefe lehnt er ab, ohne sie aufzulösen."""
    def body(rel):
        return {"tracks": [{"id": f"t{i}", "kind": "midi", "pads": {str(k): VORGABE | {"source_rel": rel(i, k)} for k in range(128)}}
                           for i in range(64)]}
    from backend import storage
    echt, geprueft = storage.safe_under, []
    monkeypatch.setattr(storage, "safe_under", lambda root, rel: geprueft.append(rel) or echt(root, rel))
    zeiten = []
    for rel, code, anzahl in ((lambda i, k: "a/" * 31 + "x.wav", 200, 1), (lambda i, k: "a/" * 31 + f"{i}-{k}.wav", 200, 64 * 128),
                              (lambda i, k: "a/" * 240 + "x.wav", 422, 0)):
        geprueft.clear()
        start = time.perf_counter()
        r = client.post(f"{P}/songs", json=body(rel), headers=auth_headers)
        zeiten.append(round(time.perf_counter() - start, 2))
        assert r.status_code == code, r.text[:300]
        assert len(geprueft) == anzahl
    print("\nSekunden (gleich, verschieden, zu tief):", zeiten)
    # Nur gegen grobe Ausreißer: Rechner sind verschieden schnell, die Zahl der Prüfungen oben ist überall gleich.
    assert max(zeiten) < 15


@pytest.mark.parametrize("feld", [{"start_s": 86_401}, {"end_s": 1e308}])
def test_zeiten_haben_eine_obergrenze(client, auth_headers, feld):
    assert client.post(f"{P}/songs", json=_mit({"36": VORGABE | feld}), headers=auth_headers).status_code == 422


def test_verweis_aus_dem_projekt_heraus_und_auf_andere_dateien(client, auth_headers, ws, tmp_path):
    """Die Endung zählt am Ziel eines Verweises, wie beim Ausliefern der Datei."""
    (ws / "generated").mkdir(exist_ok=True)
    (tmp_path / "fremd.wav").write_bytes(b"x")
    (ws / "geheim.txt").write_text("x")
    for name, ziel, code in (("raus.wav", tmp_path / "fremd.wav", "source_outside_project"),
                             ("text.wav", ws / "geheim.txt", "source_not_audio")):
        (ws / "generated" / name).symlink_to(ziel)
        body = _mit({"36": VORGABE | {"source_rel": f"generated/{name}"}})
        r = client.post(f"{P}/songs", json=body, headers=auth_headers)
        assert r.status_code == 400 and r.json()["detail"]["code"] == code


def test_fremdes_projekt_ist_unsichtbar(client, auth_headers, other_headers):
    body = _mit({"36": VORGABE})
    assert client.post(f"{P}/songs", json=body, headers=other_headers).status_code == 404
    fremd = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/songs"
    assert client.post(fremd, json=body, headers=auth_headers).status_code == 404


def test_nan_in_der_anfrage(client, auth_headers):
    raw = json.dumps(_mit({"36": VORGABE | {"tune": float("nan")}}))
    r = client.post(f"{P}/songs", content=raw, headers={**auth_headers, "content-type": "application/json"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"


def test_geloeschtes_sample_haelt_den_song_nicht_auf(client, auth_headers, ws):
    """Wie bei einem Clip auf einer Audiospur: Die Datei geht, der Song bleibt lesbar und lässt sich weiter speichern."""
    from backend import storage
    rel = f"tonstudio/clips/{storage.new_id()}.wav"
    storage.clips_dir(PROJECT_ID)
    (ws / rel).write_bytes(b"x")
    body = _mit({"36": VORGABE | {"source_rel": rel}})
    body["tracks"].append({"id": "t2", "kind": "audio", "clips": [{"id": "c", "source_rel": rel, "src_end": 1}]})
    s = client.post(f"{P}/songs", json=body, headers=auth_headers).json()
    assert client.post(f"{P}/library/delete", json={"source_rel": rel}, headers=auth_headers).status_code == 200
    assert not (ws / rel).exists()
    gelesen = client.get(f"{P}/songs/{s['id']}", headers=auth_headers).json()
    assert gelesen == s
    r = client.put(f"{P}/songs/{s['id']}", json={**gelesen, "title": "neu", "expected_version": 1}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["tracks"] == s["tracks"]
