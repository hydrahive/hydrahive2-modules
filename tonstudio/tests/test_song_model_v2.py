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
             "automation": [{"param": "gain_db", "on": True, "points": [{"tick": 0, "value": -6.0}, {"tick": 960, "value": 0.0, "hold": True}]}]},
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


RAMPE = [{"tick": 0, "bpm": 100.0, "ramp": True}, {"tick": 1920, "bpm": 140.0}, {"tick": 3840, "bpm": 90.5, "ramp": True}]


def test_tempo_rampe_schreiben_und_lesen(ws):
    """Auch am letzten Punkt bleibt das Feld stehen: Kommt später ein Punkt dahinter, gilt die Rampe."""
    S = _songs()
    s = S.create(PROJECT_ID, {**_full(), "tempo_map": copy.deepcopy(RAMPE)})
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["tempo_map"] == RAMPE and gelesen["bpm"] == 100
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1
    ohne = [{k: v for k, v in p.items() if k != "ramp"} for p in RAMPE]
    assert S.save(PROJECT_ID, s["id"], {**gelesen, "tempo_map": ohne}, expected_version=1)["tempo_map"] == ohne


def test_song_ohne_rampe_bekommt_kein_neues_feld():
    d = _song_in({"tempo_map": [{"tick": 0, "bpm": 100}, {"tick": 960, "bpm": 90, "ramp": False}]})
    assert d["tempo_map"] == [{"tick": 0, "bpm": 100.0}, {"tick": 960, "bpm": 90.0}]


@pytest.mark.parametrize("wert", [1, 0, "true", None, "linear", {}])
def test_rampe_ist_nur_ja_oder_nein(wert):
    with pytest.raises(ValueError, match="ramp"):
        _song_in({"tempo_map": [{"tick": 0, "bpm": 100, "ramp": wert}]})


def test_nur_bpm_geaendert_behaelt_die_rampe():
    S = _songs()
    s = S.create(PROJECT_ID, {**_full(), "tempo_map": copy.deepcopy(RAMPE)})
    s2 = S.save(PROJECT_ID, s["id"], {**s, "bpm": 110}, expected_version=1)
    assert s2["tempo_map"] == [{"tick": 0, "bpm": 110.0, "ramp": True}, *RAMPE[1:]]


def _eingefroren(wert) -> dict:
    song = _full()
    song["tracks"][0]["frozen"] = wert
    return song


def test_eingefrorene_spur_schreiben_lesen_und_auftauen(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _eingefroren(True))
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["tracks"][0]["frozen"] is True
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1
    auf = S.save(PROJECT_ID, s["id"], _eingefroren(False), expected_version=1)
    assert auf["version"] == 2 and "frozen" not in auf["tracks"][0]


def test_song_ohne_eingefrorene_spur_bleibt_beim_speichern_unveraendert(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _full())
    assert all("frozen" not in t for t in s["tracks"])
    assert S.save(PROJECT_ID, s["id"], _eingefroren(False), expected_version=1)["version"] == 1


@pytest.mark.parametrize("wert", [1, 0, "true", None, {}])
def test_eingefroren_ist_nur_ja_oder_nein(wert):
    with pytest.raises(ValueError, match="frozen"):
        _song_in(_eingefroren(wert))


def test_audiospur_kennt_kein_einfrieren():
    song = _full()
    song["tracks"][1]["frozen"] = True
    assert "frozen" not in _song_in(song)["tracks"][1]


@pytest.mark.parametrize("ticks", [[10], [0, 0], [0, 960, 480]])
@pytest.mark.parametrize("karte", ["tempo_map", "signature_map"])
def test_karten_beginnen_bei_null_und_steigen_an(karte, ticks):
    wert = {"bpm": 100} if karte == "tempo_map" else {"num": 4, "den": 4}
    with pytest.raises(ValidationError):
        _song_in({karte: [{"tick": t, **wert} for t in ticks]})


# ── Zeilen des Beatcomputers ──────────────────────────────────────────────────

def _mit_zeilen(rows) -> dict:
    return {"patterns": {"p": {"length": 1920, "grid": {"steps": 16, "swing": 0.25, "rows": rows}}}}


ZEILEN = {"36": {"mute": True}, "42": {"swing": 0.0, "solo": False}, "0": {"swing": 1.0}, "127": {"solo": True}}


def test_zeilen_schreiben_und_lesen(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _mit_zeilen(copy.deepcopy(ZEILEN)))
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["patterns"]["p"]["grid"] == {"steps": 16, "swing": 0.25, "rows": ZEILEN}
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1


def test_muster_ohne_zeilen_bleibt_beim_speichern_unveraendert(ws):
    S = _songs()
    s = S.create(PROJECT_ID, {"patterns": {"p": {"length": 1920, "grid": {"steps": 16, "swing": 0}}}})
    assert s["patterns"]["p"]["grid"] == {"steps": 16, "swing": 0.0}
    leer = copy.deepcopy(s)
    leer["patterns"]["p"]["grid"]["rows"] = {}
    s2 = S.save(PROJECT_ID, s["id"], leer, expected_version=1)
    assert s2["version"] == 1 and "rows" not in s2["patterns"]["p"]["grid"]


def test_alle_128_zeilen_passen():
    alle = {str(i): {"mute": True} for i in range(128)}
    assert _song_in(_mit_zeilen(alle))["patterns"]["p"]["grid"]["rows"] == alle


@pytest.mark.parametrize("name", ["128", "-1", "007", "00", "36 ", "36\n", "٣", "1.5", "", "kick"])
def test_zeilen_heissen_nur_null_bis_127(name):
    with pytest.raises(ValueError, match="rows"):
        _song_in(_mit_zeilen({"36": {"mute": True}, name: {"mute": True}}))


@pytest.mark.parametrize("zeile", [
    {"mute": 1}, {"mute": "true"}, {"mute": None}, {"solo": 0}, {"solo": None}, {"swing": -0.1}, {"swing": 1.1},
    {"swing": None}, {"swing": float("nan")}, [], None, True])
def test_kaputte_zeilen_werden_abgelehnt(zeile):
    with pytest.raises(ValueError, match="rows"):
        _song_in(_mit_zeilen({"36": zeile}))


@pytest.mark.parametrize("rows", [None, [], "36", True])
def test_zeilen_sind_ein_woerterbuch(rows):
    with pytest.raises(ValueError, match="rows"):
        _song_in(_mit_zeilen(rows))


# ── Gruppen ────────────────────────────────────────────────────────────────────

def _mit_plaetzen(slots, **spur) -> dict:
    return {"patterns": {"p": {"length": 1920}, "q": {"length": 960}},
            "tracks": [{"id": "t1", "kind": "midi", "slots": slots, **spur}]}


def test_plaetze_schreiben_und_lesen(ws):
    alle = dict.fromkeys("ABCDEFGH", "p") | {"H": "q"}
    S = _songs()
    s = S.create(PROJECT_ID, _mit_plaetzen(alle, group="g1", frozen=True) | {"groups": [{"id": "g1"}]})
    gelesen = S.get(PROJECT_ID, s["id"])
    spur = gelesen["tracks"][0]
    assert gelesen == s and spur["slots"] == alle and spur["group"] == "g1" and spur["frozen"] is True
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1


def test_spur_ohne_plaetze_bleibt_beim_speichern_unveraendert(ws):
    ohne = _mit_plaetzen({})
    del ohne["tracks"][0]["slots"]
    S = _songs()
    s = S.create(PROJECT_ID, ohne)
    assert "slots" not in s["tracks"][0]
    leer = copy.deepcopy(s)
    leer["tracks"][0]["slots"] = {}
    s2 = S.save(PROJECT_ID, s["id"], leer, expected_version=1)
    assert s2["version"] == 1 and "slots" not in s2["tracks"][0]


@pytest.mark.parametrize("slots", [
    {"I": "p"}, {"a": "p"}, {"": "p"}, {"AB": "p"}, {"A\n": "p"}, {"A": ""}, {"A": None}, {"A": 1}, {"A": ["p"]}, None, [], "A", True])
def test_kaputte_plaetze_werden_abgelehnt(slots):
    with pytest.raises(ValueError, match="slots"):
        _song_in(_mit_plaetzen(slots))


def test_platz_ohne_pattern_wird_abgelehnt():
    with pytest.raises(ValueError, match="Platz B der Spur t1 zeigt auf das Pattern x"):
        _song_in(_mit_plaetzen({"A": "p", "B": "x"}))


def test_audiospur_kennt_keine_patterns_auf_plaetzen():
    """Auf ihren Plätzen liegen Loops, siehe test_loops.py."""
    with pytest.raises(ValidationError, match="slots"):
        _song_in({"tracks": [{"id": "a", "kind": "audio", "slots": {"A": "p"}}]})


def _gruppiert(*gruppen: str | None, groups=("g1", "g2")) -> dict:
    """Eine Spur je Angabe, ``None`` ist ohne Gruppe."""
    return {"tracks": [{"id": f"t{i}", "kind": "midi", **({"group": g} if g else {})} for i, g in enumerate(gruppen)],
            "groups": [{"id": g} for g in groups]}


def test_gruppen_schreiben_und_lesen(ws):
    S = _songs()
    g = {"id": "g1", "name": "Rhythmus", "color": "#f472b6", "mute": True, "solo": False}
    s = S.create(PROJECT_ID, {**_gruppiert(None, "g1", "g1"), "groups": [g]})
    gelesen = S.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["groups"] == [g] and [t.get("group") for t in s["tracks"]] == [None, "g1", "g1"]
    assert "group" not in s["tracks"][0]
    assert S.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1


def test_song_ohne_gruppe_bekommt_kein_neues_feld(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _full())
    assert "groups" not in s and all("group" not in t for t in s["tracks"])
    leer = {**s, "groups": [], "tracks": [{**t, "group": None} for t in s["tracks"]]}
    assert S.save(PROJECT_ID, s["id"], leer, expected_version=1)["version"] == 1


def test_aufgeloeste_gruppen_kommen_nicht_zurueck(ws):
    S = _songs()
    s = S.create(PROJECT_ID, _gruppiert("g1", "g1", groups=["g1"]))
    ohne = {k: v for k, v in s.items() if k != "groups"}
    ohne["tracks"] = [{k: v for k, v in t.items() if k != "group"} for t in s["tracks"]]
    s2 = S.save(PROJECT_ID, s["id"], ohne, expected_version=1)
    assert s2["version"] == 2 and "groups" not in s2 and "groups" not in S.get(PROJECT_ID, s["id"])
    assert S.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)["groups"] == s["groups"]


def test_leere_gruppen_werden_nicht_gespeichert():
    assert [g["id"] for g in _song_in(_gruppiert("g2"))["groups"]] == ["g2"]
    assert "groups" not in _song_in(_gruppiert(None))


@pytest.mark.parametrize("body, meldung", [
    (_gruppiert("g1", None, "g1"), "nicht beieinander"),
    (_gruppiert("g1", "g2", "g1"), "nicht beieinander"),
    (_gruppiert("g3"), "die im Song fehlt"),
    (_gruppiert("g1", groups=["g1", "g1"]), "dieselbe ID g1"),
    (_gruppiert("g1", groups=[f"g{i}" for i in range(65)]), "Zu viele Gruppen"),
    ({**_gruppiert("g1"), "groups": [{"id": "g1", "color": "rot"}]}, "color"),
    ({**_gruppiert("g1"), "groups": [{"id": "g1", "name": "x" * 121}]}, "name"),
    ({**_gruppiert("g1"), "groups": [{"id": ""}]}, "id"),
])
def test_kaputte_gruppen_werden_abgelehnt(body, meldung):
    with pytest.raises(ValueError, match=meldung):
        _song_in(body)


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


def _punkte(key: str, **wert):
    return lambda n: {key: [{"tick": i, **wert} for i in range(n)]}


@pytest.mark.parametrize("bauen,grenze,meldung", [
    (lambda n: {"patterns": {f"p{i}": {"length": 1} for i in range(n)}}, 5_000, "Zu viele Patterns: 5.001 .*5.000"),
    (lambda n: {"tracks": [{"id": "t", "clips": [{"id": "c", "source_rel": "a.mp3", "src_end": 1}] * n}]}, 5_000,
     "Zu viele Clips: 5.001 .*5.000"),
    (_punkte("chords", name="Em"), 20_000, "Zu viele Akkorde: 20.001 .*20.000"),
    (_punkte("tempo_map", bpm=100), 20_000, "Zu viele Tempowechsel: 20.001 .*20.000"),
    (_punkte("signature_map", num=3, den=4), 20_000, "Zu viele Taktwechsel: 20.001 .*20.000"),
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


@pytest.mark.parametrize("bauen", [
    lambda t: {"lyrics": {"text": t}}, lambda t: {"score": {"ref": t}}, lambda t: {"tracks": [{"id": "t", "sends": {t: 1}}]},
    lambda t: {"tracks": [{"id": "t", "inserts": [{"x": t}]}]}])
def test_frei_geformte_teile_haben_eine_gemeinsame_grenze(bauen):
    """Sie landen unverändert in song.json und in jeder Version."""
    _song_in(bauen("x" * 3_900_000))
    with pytest.raises(ValidationError, match="zu groß"):
        _song_in(bauen("x" * 4_100_000))


def test_zu_viele_clips_werden_vor_der_pfadpruefung_abgelehnt(client, auth_headers, monkeypatch):
    from backend import storage
    monkeypatch.setattr(storage, "safe_under", lambda *_: pytest.fail("Pfade geprüft"))
    r = client.post(f"{P}/songs", json={"tracks": [{"id": "t", "clips": [{"source_rel": "a"}] * 5_001}]}, headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["params"]["message"].startswith("Zu viele Clips")


def test_anfrage_genau_an_der_groessengrenze_ok_darueber_413(client, auth_headers):
    from backend import _http
    H = {**auth_headers, "Content-Type": "application/json"}
    body = b'{"title":"a"}'
    voll = body + b" " * (_http.MAX_SONG_BYTES - len(body))
    assert client.post(f"{P}/songs", content=voll, headers=H).status_code == 200
    s = client.post(f"{P}/songs", json={}, headers=auth_headers).json()
    for r in (client.post(f"{P}/songs", content=voll + b" ", headers=H),
              client.post(f"{P}/songs", content=iter([voll, b" "]), headers=H),          # ohne Content-Length
              client.put(f"{P}/songs/{s['id']}", content=voll + b" ", headers=H)):
        assert r.status_code == 413 and r.json()["detail"]["code"] == "invalid_song"
        assert "höchstens 16 MB" in r.json()["detail"]["params"]["message"]


def test_angekuendigte_uebergroesse_wird_gar_nicht_gelesen():
    import asyncio

    from starlette.requests import Request

    from backend import _http

    async def receive():
        pytest.fail("Die Grenze gilt schon vor dem Lesen")
    scope = {"type": "http", "method": "POST", "headers": [(b"content-length", b"99999999")]}
    with pytest.raises(Exception) as e:
        asyncio.run(_http.song_body(Request(scope, receive), ("u", "user")))
    assert e.value.status_code == 413


@pytest.mark.parametrize("roh", ["", "kein json", "[]", "5", '{"a":' * 100_000])
def test_unlesbare_anfrage_ist_422(client, auth_headers, roh):
    r = client.post(f"{P}/songs", content=roh, headers={**auth_headers, "Content-Type": "application/json"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"


def test_ohne_anmeldung_401_vor_jeder_pruefung(client):
    assert client.post(f"{P}/songs", content="kein json").status_code == 401


def test_doppelte_spur_id_wird_abgelehnt():
    """Der Klangmotor führt Spuren nach ihrer ID, zwei gleiche fielen dort zusammen."""
    with pytest.raises(ValidationError, match="Zwei Spuren haben dieselbe ID"):
        _song_in({"tracks": [{"id": "t"}, {"id": "t", "kind": "midi"}]})


@pytest.mark.parametrize("ebenen", [60, 300, 2000])
@pytest.mark.parametrize("feld", ["inserts", "lyrics", "score"])
def test_zu_tief_verschachtelt_ist_422(client, auth_headers, feld, ebenen):
    tief = '{"a":' + "[" * ebenen + "]" * ebenen + "}"
    body = '{"%s":%s}' % (feld, tief) if feld in ("lyrics", "score") else '{"tracks":[{"id":"t","%s":[%s]}]}' % (feld, tief)
    r = client.post(f"{P}/songs", content=body, headers={**auth_headers, "Content-Type": "application/json"})
    assert r.status_code == 422 and "zu tief" in r.json()["detail"]["params"]["message"]


@pytest.mark.parametrize("wert", ["abc", [1], {"a": 1}])
def test_ungueltige_erwartete_version_ist_422(client, auth_headers, wert):
    s = client.post(f"{P}/songs", json={}, headers=auth_headers).json()
    r = client.put(f"{P}/songs/{s['id']}", json={**s, "expected_version": wert}, headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_request"


def test_nicht_speicherbare_zeichen_in_der_clip_quelle(client, auth_headers):
    body = r'{"tracks":[{"id":"t","clips":[{"id":"c","src_end":1,"source_rel":"a\ud800"}]}]}'
    r = client.post(f"{P}/songs", content=body, headers={**auth_headers, "Content-Type": "application/json"})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "source_outside_project"


def test_unlesbare_song_datei_ist_422(client, auth_headers, ws):
    s = client.post(f"{P}/songs", json={}, headers=auth_headers).json()
    for kaputt in ('{"format": "hydra', "[]"):
        (ws / "tonstudio" / "songs" / s["id"] / "song.json").write_text(kaputt)
        r = client.get(f"{P}/songs/{s['id']}", headers=auth_headers)
        assert r.status_code == 422 and r.json()["detail"]["code"] == "song_format_unknown"
        assert client.get(f"{P}/songs", headers=auth_headers).json() == []


def test_umbenennen_ueber_die_route_behaelt_noten_und_bloecke(client, auth_headers):
    s = client.post(f"{P}/songs", json=_full(), headers=auth_headers).json()
    r = client.put(f"{P}/songs/{s['id']}", json={**s, "title": "Neu", "expected_version": 1}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["title"] == "Neu"
    for k in ("patterns", "tracks", "tempo_map", "signature_map", "chords", "sections", "score"):
        assert r.json()[k] == _full()[k]


def test_eingefroren_und_gruppe_zusammen():
    """Beide Felder fehlen, wenn sie nichts sagen, und jedes für sich bleibt erhalten."""
    from backend.song_model_midi import MidiTrack
    spur = {"id": "a", "kind": "midi"}
    felder = [{}, {"group": "g"}, {"frozen": True}, {"group": "g", "frozen": True}]
    for extra in felder:
        out = MidiTrack.model_validate({**spur, **extra}).model_dump()
        assert {k: out[k] for k in ("group", "frozen") if k in out} == extra


# ── Tempo eines Audio-Clips ────────────────────────────────────────────────────

def _clip_mit(**mehr) -> dict:
    clip = {"id": "c", "source_rel": "a.mp3", "src_end": 4, **mehr}
    return _song_in({"tracks": [{"id": "t", "clips": [clip]}]})["tracks"][0]["clips"][0]


@pytest.mark.parametrize("tempo", [0.5, 0.8, 1.25, 2])
def test_clip_tempo_bleibt_erhalten(tempo):
    assert _clip_mit(tempo=tempo)["tempo"] == tempo


def test_clip_ohne_eigenes_tempo_hat_kein_feld():
    assert "tempo" not in _clip_mit() and _clip_mit(tempo=1) == _clip_mit()


@pytest.mark.parametrize("tempo", [0, 0.49, 2.01, -1, float("nan"), float("inf"), "schnell", None])
def test_clip_tempo_ausserhalb_der_grenzen(tempo):
    with pytest.raises(ValidationError):
        _clip_mit(tempo=tempo)


def test_clip_tempo_hat_im_browser_dieselben_grenzen():
    from pathlib import Path

    from backend.song_model import CLIP_TEMPO
    text = (Path(__file__).resolve().parents[1] / "frontend" / "edit" / "clipTime.ts").read_text()
    assert f"CLIP_TEMPO = [{CLIP_TEMPO[0]:g}, {CLIP_TEMPO[1]:g}] as const" in text
