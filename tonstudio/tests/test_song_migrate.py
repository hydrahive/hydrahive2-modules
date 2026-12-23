"""v1-Songs öffnen und anheben (SPEC-STUDIO.md §4): lesen ohne zu schreiben, anheben beim ersten Speichern."""
from __future__ import annotations

import copy
import hashlib
import json

import pytest

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
SID = "a" * 32


def _songs():
    from backend import songs
    return songs


def _v1(**kw) -> dict:
    return {
        "format": "hydrahive.song", "format_version": 1, "id": SID, "version": 7,
        "created_at": "2026-11-01T10:00:00Z", "updated_at": "2026-11-02T10:00:00Z",
        "title": "Die Klans V", "bpm": 132.0, "key": "D minor", "time_signature": "3/4",
        "sections": [{"id": "s1", "name": "Intro", "kind": "intro", "t_start": 0.0, "t_end": 16.0,
                      "lyrics_section": "intro"},
                     {"id": "s2", "name": "Strophe", "kind": "verse", "t_start": 16.0, "t_end": 47.3,
                      "lyrics_section": None}],
        "tracks": [{"id": "t1", "name": "Full Mix", "role": "full", "gain_db": -1.0, "pan": 0.25, "mute": False,
                    "solo": True, "clips": [{"id": "c1", "source_rel": "tonstudio/clips/ab.mp3", "t_start": 1.25,
                                             "src_start": 0.5, "src_end": 32.0, "gain_db": 2.0, "fade_in": 0.5,
                                             "fade_out": 2.0}]}],
        "master": {"gain_db": -2.0, "loudness_lufs": -16.0},
        "lyrics": {"ref": "lyrics.md"}, "score": {"ref": None}, **kw,
    }


def _lege_ab(ws, song: dict, ordner: str = "songs"):
    """Datei so schreiben, wie Modul 0.3.x sie geschrieben hat (Einrückung 2)."""
    f = ws / "tonstudio" / ordner / song["id"] / "song.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(song, ensure_ascii=False, indent=2), "utf-8")
    return f


def _sha(path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ── upgrade (reine Funktion) ───────────────────────────────────────────────────

def test_anheben_mit_bpm_abschnitten_und_clips():
    from backend.song_migrate import upgrade
    alt = _v1()
    vorher = copy.deepcopy(alt)
    neu = upgrade(alt)
    assert alt == vorher, "reine Funktion: Eingabe bleibt unverändert"
    assert neu["format_version"] == 2 and neu["ppq"] == 480
    assert neu["tempo_map"] == [{"tick": 0, "bpm": 132.0}]
    assert neu["signature_map"] == [{"tick": 0, "num": 3, "den": 4}]
    assert neu["sections"][0] == {"id": "s1", "name": "Intro", "kind": "intro", "lyrics_section": "intro",
                                  "tick_start": 0, "tick_end": 16896}
    assert neu["sections"][1]["tick_start"] == 16896 and neu["sections"][1]["tick_end"] == round(47.3 * 132 * 8)
    spur = neu["tracks"][0]
    assert spur["kind"] == "audio"
    assert {k: spur[k] for k in alt["tracks"][0]} == alt["tracks"][0]
    for k in ("id", "version", "title", "bpm", "key", "time_signature", "master", "lyrics", "score", "created_at",
              "updated_at"):
        assert neu[k] == alt[k]


def test_anheben_ohne_bpm_nimmt_120_und_laesst_abschnitte_an_ihrer_stelle():
    from backend.song_migrate import upgrade
    alt = _v1(bpm=None)
    neu = upgrade(alt)
    assert neu["bpm"] == 120.0 and neu["tempo_map"] == [{"tick": 0, "bpm": 120.0}]
    for a, n in zip(alt["sections"], neu["sections"]):
        assert n["tick_start"] / 480 * 60 / 120 == pytest.approx(a["t_start"], abs=0.001)
        assert n["tick_end"] / 480 * 60 / 120 == pytest.approx(a["t_end"], abs=0.001)


def test_v2_kommt_unveraendert_zurueck():
    from backend.song_migrate import upgrade
    neu = upgrade(_v1())
    assert upgrade(neu) == neu


@pytest.mark.parametrize("alt", [
    _v1(), _v1(bpm=None), _v1(sections=[], tracks=[]),
    _v1(time_signature="4/5"), _v1(time_signature="0/4"),
    _v1(sections=[{"id": "s", "name": "", "kind": "other", "t_start": 5.0, "t_end": 5.0, "lyrics_section": None}]),
    _v1(sections=[{"id": "s", "name": "", "kind": "other", "t_start": 9.0, "t_end": 1.0, "lyrics_section": None}]),
    _v1(sections=[{"id": "s", "name": "", "kind": "other", "t_start": 0.0, "t_end": 1e300, "lyrics_section": None}]),
])
def test_angehobener_song_besteht_die_pruefung_unveraendert(alt):
    """Alles, was v1 speichern durfte, muss sich nach dem Anheben auch wieder speichern lassen."""
    from backend.song_migrate import upgrade
    from backend.song_model import SongIn
    neu = upgrade(alt)
    geprueft = SongIn.model_validate(neu).model_dump(mode="json")
    assert {k: neu[k] for k in geprueft} == geprueft


def _gleiche_ids(*ids: str) -> dict:
    spur = _v1()["tracks"][0]
    return _v1(tracks=[{**spur, "id": i, "name": f"Spur {n}"} for n, i in enumerate(ids)])


@pytest.mark.parametrize("ids,erwartet", [
    (["t", "t", "t"], ["t", "t-2", "t-3"]),
    (["t", "t", "t-2", "t-2"], ["t", "t-3", "t-2", "t-2-2"]),        # vorhandene IDs behält ihr Besitzer
    (["x" * 64, "x" * 64], ["x" * 64, "x" * 62 + "-2"]),             # höchstens 64 Zeichen
    (["a", "b"], ["a", "b"]),
])
def test_doppelte_spur_ids_werden_beim_anheben_eindeutig(ids, erwartet):
    """v1 prüfte das nicht, v2 lehnt es ab. Die erste Spur behält ihre ID, Verweise darauf gelten also weiter."""
    from backend.song_migrate import upgrade
    from backend.song_model import SongIn
    alt = _gleiche_ids(*ids)
    vorher = copy.deepcopy(alt)
    neu = upgrade(alt)
    assert [t["id"] for t in neu["tracks"]] == erwartet and alt == vorher
    assert [{**t, "id": 0} for t in SongIn.model_validate(neu).model_dump(mode="json")["tracks"]] == \
        [{**t, "id": 0} for t in neu["tracks"]], "außer der ID bleibt jede Spur gleich"


def test_route_v1_mit_doppelter_spur_id_speichern_und_zurueckholen(client, auth_headers, ws):
    sid = "d" * 32
    f = _lege_ab(ws, {**_gleiche_ids("t", "t"), "id": sid})
    vorher = _sha(f)
    song = client.get(f"{P}/songs/{sid}", headers=auth_headers).json()
    r = client.put(f"{P}/songs/{sid}", json={**song, "expected_version": 7}, headers=auth_headers)
    assert r.status_code == 200, r.json()
    assert r.json()["version"] == 8 and r.json()["tracks"] == song["tracks"]
    assert _sha(f.parent / "versions" / "7.json") == vorher, "der v1-Stand bleibt unverändert"
    r = client.post(f"{P}/songs/{sid}/versions/7/restore", json={"expected_version": 8}, headers=auth_headers)
    assert r.status_code == 200, r.json()
    assert [(t["id"], t["name"]) for t in r.json()["tracks"]] == [("t", "Spur 0"), ("t-2", "Spur 1")]


# ── Ablage ─────────────────────────────────────────────────────────────────────

def test_lesen_hebt_an_ohne_die_datei_zu_aendern(ws):
    f = _lege_ab(ws, _v1())
    vorher = _sha(f)
    song = _songs().get(PROJECT_ID, SID)
    _songs().list_songs(PROJECT_ID)
    assert song["format_version"] == 2 and song["version"] == 7
    assert _sha(f) == vorher and [p.name for p in f.parent.iterdir()] == ["song.json"]


def test_erstes_speichern_hebt_an_und_bewahrt_den_v1_stand(ws):
    S = _songs()
    f = _lege_ab(ws, _v1())
    vorher = _sha(f)
    s = S.save(PROJECT_ID, SID, {**S.get(PROJECT_ID, SID), "title": "Neu"}, expected_version=7)
    assert s["version"] == 8 and s["title"] == "Neu"
    datei = json.loads(f.read_text("utf-8"))
    assert datei == s and datei["format_version"] == 2 and datei["created_at"] == "2026-11-01T10:00:00Z"
    assert _sha(f.parent / "versions" / "7.json") == vorher, "v1-Stand liegt byte-gleich als Version vor"


def test_erstes_speichern_hebt_auch_ohne_aenderung_an_danach_nicht_mehr(ws):
    S = _songs()
    f = _lege_ab(ws, _v1())
    s = S.save(PROJECT_ID, SID, S.get(PROJECT_ID, SID), expected_version=7)
    assert s["version"] == 8 and json.loads(f.read_text("utf-8"))["format_version"] == 2
    assert S.save(PROJECT_ID, SID, s, expected_version=8)["version"] == 8
    assert [p.name for p in (f.parent / "versions").iterdir()] == ["7.json"]


def test_v1_in_liste_und_papierkorb_sichtbar(ws):
    S = _songs()
    _lege_ab(ws, _v1())
    _lege_ab(ws, _v1(id="b" * 32, title="Weg"), "trash")
    assert [(x["id"], x["title"], x["tracks"]) for x in S.list_songs(PROJECT_ID)] == [(SID, "Die Klans V", 1)]
    assert [x["title"] for x in S.list_trash(PROJECT_ID)] == ["Weg"]
    assert S.restore(PROJECT_ID, "b" * 32) and S.get(PROJECT_ID, "b" * 32)["format_version"] == 2


@pytest.mark.parametrize("fremd", [{"format_version": 3}, {"format_version": 0}, {"format_version": "1"},
                                   {"format_version": None}, {"format": "anderes.format"}])
def test_unbekannte_formate_werden_abgelehnt_und_nicht_angefasst(ws, fremd):
    S = _songs()
    f = _lege_ab(ws, _v1(**fremd))
    vorher = _sha(f)
    with pytest.raises(S.SongFormatError):
        S.get(PROJECT_ID, SID)
    with pytest.raises(S.SongFormatError):
        S.save(PROJECT_ID, SID, {"title": "x"}, expected_version=7)
    assert _sha(f) == vorher


def test_route_v1_lesen_speichern_und_v3_ablehnen(client, auth_headers, ws):
    f = _lege_ab(ws, _v1())
    song = client.get(f"{P}/songs/{SID}", headers=auth_headers).json()
    r = client.put(f"{P}/songs/{SID}", json={**song, "title": "Neu", "expected_version": 7}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["version"] == 8 and r.json()["tracks"] == song["tracks"]
    f.write_text(json.dumps(_v1(format_version=3)))
    r = client.get(f"{P}/songs/{SID}", headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "song_format_unknown"
