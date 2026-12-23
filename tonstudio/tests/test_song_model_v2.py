"""Song-Format v2: Noten, Patterns, Blöcke, Karten und Grenzen (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import copy
import json

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"


def _songs():
    from backend import songs
    return songs


def _song_in(body: dict) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(body).model_dump(mode="json")


def _full() -> dict:
    """Ein Song, der jedes Feld aus §4 nutzt."""
    return {
        "title": "Voll", "key": "E minor", "ppq": 480,
        "tempo_map": [{"tick": 0, "bpm": 104.0}, {"tick": 7680, "bpm": 96.5}],
        "signature_map": [{"tick": 0, "num": 6, "den": 8}, {"tick": 2880, "num": 4, "den": 4}],
        "chords": [{"tick": 0, "name": "Em"}, {"tick": 1920, "name": "C"}],
        "sections": [{"id": "s1", "name": "Refrain", "kind": "chorus", "tick_start": 15360, "tick_end": 30720,
                      "lyrics_section": "Chorus"}],
        "patterns": {
            "p1": {"name": "Beat A", "kind": "drums", "length": 1920, "grid": {"steps": 16, "swing": 0.25},
                   "notes": [[0, 120, 36, 110], [480, 120, 38, 100, {"p": 0.5, "r": 3, "s": -10}],
                             [960, 60, 42, 1, {"r": 2}]],
                   "events": [[0, "cc", 64, 127], [0, "bend", 8192], [0, "program", 48], [5, "pressure", 90]]},
        },
        "tracks": [
            {"id": "t1", "kind": "midi", "name": "Drums", "role": "drums", "color": "#69d7ff",
             "instrument": {"soundfont": "builtin", "bank": 0, "program": 0, "drums": True, "drum_map": "gm"},
             "transpose": -12, "velocity_offset": 5, "delay_ms": -7.5,
             "parts": [{"id": "b1", "pattern_id": "p1", "tick_start": 0, "length": 7680, "offset": 240, "mute": True}],
             "gain_db": -3.0, "pan": 0.5, "mute": False, "solo": True,
             "inserts": [{"type": "eq", "on": True}], "sends": {"hall": -12.0},
             "automation": [{"param": "gain_db", "points": [[0, -6.0]]}]},
            {"id": "t9", "kind": "audio", "name": "Produktion 3", "role": "full", "color": None,
             "clips": [{"id": "c1", "source_rel": "tonstudio/clips/a.mp3", "t_start": 1.5, "src_start": 0.0,
                        "src_end": 30.0, "gain_db": 0.0, "fade_in": 0.5, "fade_out": 2.0}],
             "gain_db": 0.0, "pan": 0.0, "mute": False, "solo": False, "inserts": [], "sends": {}, "automation": []},
        ],
        "master": {"gain_db": 0.0, "loudness_lufs": -14.0},
        "lyrics": {"ref": None}, "score": {"ref": {"file": "scores/a.mid"}, "copyright": "(c) Test"},
    }


# ── Hin und zurück ─────────────────────────────────────────────────────────────

def test_schreiben_und_lesen_ergibt_denselben_inhalt():
    S = _songs()
    body = _full()
    s = S.create(PROJECT_ID, copy.deepcopy(body))
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["format_version"] == 2
    assert {k: gelesen[k] for k in body} == body
    assert gelesen["bpm"] == 104.0 and gelesen["time_signature"] == "6/8"


def test_ausgabe_enthaelt_keine_tupel():
    """Review-Fokus 1: Tupel wären ungleich den JSON-Listen aus der Datei."""
    d = _song_in(_full())
    assert d == json.loads(json.dumps(d))
    assert isinstance(d["patterns"]["p1"]["notes"][0], list)


def test_unveraendert_speichern_ergibt_dieselbe_version(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _full())
    again = S.save(PROJECT_ID, s["id"], S.get(PROJECT_ID, s["id"]), expected_version=1)
    assert again["version"] == 1
    assert not (ws / "tonstudio" / "songs" / s["id"] / "versions").exists()


def test_eine_geaenderte_note_ergibt_eine_neue_version():
    S = _songs()
    s = S.create(PROJECT_ID, _full())
    neu = copy.deepcopy(s)
    neu["patterns"]["p1"]["notes"][0][2] = 37
    s2 = S.save(PROJECT_ID, s["id"], neu, expected_version=1)
    assert s2["version"] == 2 and s2["patterns"]["p1"]["notes"][0] == [0, 120, 37, 110]


# ── Karten ─────────────────────────────────────────────────────────────────────

def test_ohne_karten_gelten_bpm_und_taktart():
    d = _song_in({"bpm": 132, "time_signature": "3/4"})
    assert d["tempo_map"] == [{"tick": 0, "bpm": 132.0}]
    assert d["signature_map"] == [{"tick": 0, "num": 3, "den": 4}]
    d = _song_in({})
    assert d["tempo_map"] == [{"tick": 0, "bpm": 120.0}] and d["bpm"] == 120.0 and d["time_signature"] == "4/4"


def test_anzeigewerte_folgen_dem_ersten_karteneintrag():
    d = _song_in({"bpm": 60, "time_signature": "3/4", "tempo_map": [{"tick": 0, "bpm": 99}],
                  "signature_map": [{"tick": 0, "num": 7, "den": 8}]})
    assert d["bpm"] == 99 and d["time_signature"] == "7/8"


def test_nur_bpm_geaendert_wirkt_auf_den_ersten_karteneintrag():
    """Wer nur den Anzeige-Wert ändert (alte Oberfläche), dessen Änderung geht nicht still verloren."""
    S = _songs()
    s = S.create(PROJECT_ID, _full())
    s2 = S.save(PROJECT_ID, s["id"], {**s, "bpm": 110, "time_signature": "3/4"}, expected_version=1)
    assert s2["bpm"] == 110 and s2["tempo_map"] == [{"tick": 0, "bpm": 110.0}, {"tick": 7680, "bpm": 96.5}]
    assert s2["time_signature"] == "3/4" and s2["signature_map"][0] == {"tick": 0, "num": 3, "den": 4}
    assert s2["signature_map"][1:] == s["signature_map"][1:]


@pytest.mark.parametrize("ticks", [[10], [0, 0], [0, 960, 480]])
@pytest.mark.parametrize("karte", ["tempo_map", "signature_map"])
def test_karten_beginnen_bei_null_und_steigen_an(karte, ticks):
    wert = {"bpm": 100} if karte == "tempo_map" else {"num": 4, "den": 4}
    with pytest.raises(ValidationError):
        _song_in({karte: [{"tick": t, **wert} for t in ticks]})


# ── Noten, Ereignisse, Blöcke ──────────────────────────────────────────────────

def _mit(note=None, event=None) -> dict:
    return {"patterns": {"p": {"length": 1920, "notes": [note] if note else [], "events": [event] if event else []}}}


@pytest.mark.parametrize("note", [
    [0, 1, 0, 1], [0, 1, 127, 127], [0, 1, 60, 64, {}], [0, 1, 60, 64, {"p": 0}], [0, 1, 60, 64, {"p": 1, "r": 8}],
    [0, 1, 60, 64, {"s": -30}],
])
def test_gueltige_noten_bleiben_unveraendert(note):
    assert _song_in(_mit(note=note))["patterns"]["p"]["notes"] == [note]


@pytest.mark.parametrize("note", [
    [0, 120, 128, 100], [0, 120, -1, 100], [0, 120, 60, 0], [0, 120, 60, 128], [-1, 120, 60, 100], [0, 0, 60, 100],
    [0, 120, 60], [0, 120, 60, 100, {"p": 1.5}], [0, 120, 60, 100, {"r": 0}], [0, 120, 60, 100, {"r": 9}],
    [0, 120, 60, 100, {}, 1], [0.5, 120, 60, 100], "note",
])
def test_ungueltige_noten_werden_abgelehnt(note):
    with pytest.raises(ValidationError):
        _song_in(_mit(note=note))


@pytest.mark.parametrize("event", [
    [0, "cc", 128, 0], [0, "cc", 1, 128], [0, "cc", 1], [0, "bend", 16384], [0, "bend", -1], [0, "program", 128],
    [0, "pressure", 128], [-1, "bend", 0], [0, "sysex", 1], [0], [], 7,
])
def test_ungueltige_ereignisse_werden_abgelehnt(event):
    with pytest.raises(ValidationError):
        _song_in(_mit(event=event) if event else {"patterns": {"p": {"length": 1, "events": [event]}}})


def _midi(parts: list[dict], **kw) -> dict:
    return {"id": "t", "kind": "midi", "parts": parts, **kw}


def test_block_ohne_pattern_wird_abgelehnt():
    with pytest.raises(ValidationError, match="Block b1 .*Pattern.*fehlt"):
        _song_in({"tracks": [_midi([{"id": "b1", "pattern_id": "weg", "length": 10}])]})


def test_zwei_bloecke_duerfen_dasselbe_pattern_nutzen():
    d = _song_in({**_mit(), "tracks": [_midi([{"id": "a", "pattern_id": "p", "length": 10},
                                              {"id": "b", "pattern_id": "p", "tick_start": 10, "length": 10}])]})
    assert [b["pattern_id"] for b in d["tracks"][0]["parts"]] == ["p", "p"]


def test_spur_ohne_art_ist_eine_audiospur():
    t = _song_in({"tracks": [{"id": "t"}]})["tracks"][0]
    assert t["kind"] == "audio" and t["clips"] == [] and "parts" not in t


def test_midi_spur_hat_bloecke_und_instrument_mit_standard():
    t = _song_in({"tracks": [{"id": "t", "kind": "midi"}]})["tracks"][0]
    assert t["parts"] == [] and "clips" not in t
    assert t["instrument"] == {"soundfont": "builtin", "bank": 0, "program": 0, "drums": False, "drum_map": "gm"}


@pytest.mark.parametrize("track", [
    {"id": "t", "kind": "audio", "parts": [{"id": "b", "pattern_id": "p", "length": 1}]},
    {"id": "t", "parts": [{"id": "b", "pattern_id": "p", "length": 1}]},
    {"id": "t", "kind": "midi", "clips": [{"id": "c", "source_rel": "a.mp3", "src_end": 1}]},
    {"id": "t", "kind": "video"}, "spur",
    {"id": "t", "kind": "midi", "instrument": {"soundfont": "../../etc/passwd"}},
    {"id": "t", "color": "red; background:url(x)"},
])
def test_ungueltige_spuren_werden_abgelehnt(track):
    """Falsch zugeordneter Inhalt wird gemeldet statt still weggeworfen."""
    with pytest.raises(ValidationError):
        _song_in({**_mit(), "tracks": [track]})


def test_nan_und_unendlich_werden_ueberall_abgelehnt():
    """NaN ist kein JSON: Der Song wäre danach nicht mehr auslieferbar."""
    for body in ({"tempo_map": [{"tick": 0, "bpm": float("nan")}]},
                 {"tracks": [{"id": "t", "clips": [{"id": "c", "source_rel": "a", "src_end": float("inf")}]}]},
                 {"tracks": [{"id": "t", "sends": {"hall": float("nan")}}]},
                 {"score": {"ref": None, "x": [float("inf")]}}):
        with pytest.raises(ValidationError):
            _song_in(body)


def test_andere_aufloesung_wird_abgelehnt():
    with pytest.raises(ValidationError):
        _song_in({"ppq": 960})


# ── Grenzen ────────────────────────────────────────────────────────────────────

def _spuren(n: int) -> dict:
    return {"tracks": [{"id": f"t{i}", "kind": "midi"} for i in range(n)]}


def _noten(n: int) -> dict:
    halb = n // 2
    return {"patterns": {"a": {"length": 1920, "notes": [[i, 1, 60, 100] for i in range(halb)]},
                         "b": {"length": 1920, "notes": [[i, 1, 60, 100] for i in range(n - halb)]}}}


def _ereignisse(n: int) -> dict:
    halb = n // 2
    return {"patterns": {"a": {"length": 1920, "events": [[i, "cc", 1, 64] for i in range(halb)]},
                         "b": {"length": 1920, "events": [[i, "bend", 8192] for i in range(n - halb)]}}}


def _bloecke(n: int) -> dict:
    parts = [{"id": f"b{i}", "pattern_id": "p", "tick_start": i, "length": 1} for i in range(n)]
    return {**_mit(), "tracks": [_midi(parts[:n // 2]), {**_midi(parts[n // 2:]), "id": "t2"}]}


@pytest.mark.parametrize("bauen,grenze,meldung", [
    (_spuren, 64, "Zu viele Spuren: 65 .*64"),
    (_noten, 100_000, "Zu viele Noten: 100.001 .*100.000"),
    (_ereignisse, 200_000, "Zu viele Ereignisse: 200.001 .*200.000"),
    (_bloecke, 2_000, "Zu viele Blöcke: 2.001 .*2.000"),
])
def test_grenze_genau_am_limit_ok_eins_darueber_abgelehnt(bauen, grenze, meldung):
    _song_in(bauen(grenze))
    with pytest.raises(ValidationError, match=meldung):
        _song_in(bauen(grenze + 1))


def test_route_nennt_die_grenze_verstaendlich(client, auth_headers):
    r = client.post(f"{P}/songs", json=_spuren(65), headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"
    assert r.json()["detail"]["params"]["message"] == "Zu viele Spuren: 65 (höchstens 64)"


def test_route_nennt_bei_noten_die_wahre_ursache(client, auth_headers):
    r = client.post(f"{P}/songs", json=_mit(note=[0, 120, 60, 100, {"p": 1.5}]), headers=auth_headers)
    message = r.json()["detail"]["params"]["message"]
    assert r.status_code == 422 and message.startswith("patterns.p.notes.0.4.p: "), message


def test_route_kaputte_spur_ist_422_statt_absturz(client, auth_headers):
    for body in ({"tracks": ["x"]}, {"tracks": 5}, {"patterns": []}, {"tracks": [{"id": "t", "clips": ["x"]}]}):
        assert client.post(f"{P}/songs", json=body, headers=auth_headers).status_code == 422, body


def test_umbenennen_ueber_die_route_behaelt_noten_und_bloecke(client, auth_headers):
    s = client.post(f"{P}/songs", json=_full(), headers=auth_headers).json()
    r = client.put(f"{P}/songs/{s['id']}", json={**s, "title": "Neu", "expected_version": 1}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["title"] == "Neu"
    for k in ("patterns", "tracks", "tempo_map", "signature_map", "chords", "sections", "score"):
        assert r.json()[k] == _full()[k]
