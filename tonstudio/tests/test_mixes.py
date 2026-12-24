"""J4: Mix-Stände – Format, Grenzen, alte Songs (SPEC-STUDIO.md §4). Die Funktionen dazu prüft frontend/edit/mixes.test.ts."""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
EDIT = Path(__file__).resolve().parents[1] / "frontend" / "edit"
KURVE = {"param": "gain_db", "on": True, "points": [{"tick": 0, "value": -6}, {"tick": 960, "value": 0, "hold": True}]}
KETTE = {"on": True, "source": "weg", "pitch": 36, "amount_db": 18, "attack_ms": 2, "release_ms": 300}
ZUG = {"mute": True, "solo": True, "gain_db": -6, "pan": 0.5, "sends": {"reverb": 0.3}, "sidechain": KETTE, "automation": [KURVE],
       "effects": {"filter": {"on": True, "type": "highpass", "freq": 200, "q": 1}}}
SUMME = {"gain_db": -2, "loudness_lufs": -16, "limiter": {"on": True, "ceiling_db": -3, "release_ms": 50}, "automation": [KURVE]}
LEER = {"gain_db": 0, "loudness_lufs": -14}


def _stand(**teile) -> dict:
    return {"id": "m1", "name": "Laut", "created_at": "2026-12-24T08:00:00Z", "tracks": {}, "groups": {}, "master": LEER, **teile}


def _song(*staende) -> dict:
    return {"tracks": [{"id": "t", "kind": "midi", "group": "g"}], "groups": [{"id": "g"}], **({"mixes": list(staende)} if staende else {})}


def _lesen(*staende) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(_song(*staende)).model_dump(mode="json")


VOLL = _stand(tracks={"t": ZUG, "geloescht": {}}, groups={"g": ZUG}, master=SUMME, returns={"reverb": {"length_s": 4}})


def test_speichern_aendern_und_alter_stand(ws):
    from backend import songs
    s = songs.create(PROJECT_ID, _song(VOLL))
    gelesen = s["mixes"][0]
    assert songs.get(PROJECT_ID, s["id"]) == s and gelesen["returns"]["reverb"]["length_s"] == 4
    assert {k: v for k, v in gelesen.items() if k != "returns"} == {k: v for k, v in VOLL.items() if k != "returns"}
    assert songs.save(PROJECT_ID, s["id"], s, expected_version=1)["version"] == 1, "unverändert"
    s2 = songs.save(PROJECT_ID, s["id"], {**copy.deepcopy(s), "mixes": []}, expected_version=1)
    assert s2["version"] == 2 and "mixes" not in s2, "der letzte Stand ist weg, das Feld auch"
    assert songs.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)["mixes"] == s["mixes"]


def test_alter_song_bleibt_byte_fuer_byte_gleich(ws):
    from backend import songs
    s = songs.create(PROJECT_ID, _song())
    assert "mixes" not in s
    assert json.dumps(songs.save(PROJECT_ID, s["id"], {**copy.deepcopy(s), "mixes": []}, expected_version=1)) == json.dumps(s)


def test_grundstellung_fehlt_der_eintrag_bleibt():
    zug = {"mute": False, "solo": False, "gain_db": 0, "pan": 0, "sends": {"echo": 0}, "effects": {}, "sidechain": {}, "automation": []}
    stand = _lesen(_stand(tracks={"t": zug}, returns={}, unbekannt=1))["mixes"][0]
    assert stand == _stand(tracks={"t": {}})


NICHT_IM_MIX = {
    "spur": {"id", "name", "role", "color", "inserts", "group"},          # ``inserts`` hat keine Wirkung
    "audio": {"kind", "clips", "slots"},
    "midi": {"kind", "role", "instrument", "transpose", "velocity_offset", "delay_ms", "parts", "frozen", "slots", "pads"},
}


def test_jedes_mischpult_feld_steht_im_stand():
    """Schlägt an, wenn Spur, Gruppe oder Summe ein Feld bekommen: Es gehört in den Stand oder oben in die Ausnahmen."""
    from backend.song_model import SongIn, Track
    from backend.song_model_midi import MidiTrack, TrackBase, TrackGroup
    from backend.song_model_mix import NOT_MIXED, ChannelMix, Master, Mix
    felder = set(ChannelMix.model_fields)
    assert felder == set(ZUG) == set(TrackGroup.model_fields) - set(NOT_MIXED) == set(TrackBase.model_fields) - NICHT_IM_MIX["spur"]
    for klasse, art in ((Track, "audio"), (MidiTrack, "midi")):
        assert set(klasse.model_fields) == felder | NICHT_IM_MIX["spur"] | NICHT_IM_MIX[art], art
    assert Mix.model_fields["master"].annotation is SongIn.model_fields["master"].annotation is Master
    assert Mix.model_fields["returns"].annotation is SongIn.model_fields["returns"].annotation
    assert set(Master.model_fields) == set(SUMME)
    for name in felder:         # dieselben Bausteine, also auch dieselben Grenzen
        for quelle in (TrackGroup, TrackBase):
            assert repr(ChannelMix.model_fields[name]) == repr(quelle.model_fields[name]), name


def test_felder_grenzen_und_zeitform_im_browser_gleich():
    from backend.song_model_mix import CREATED_AT, MAX_MIX_POINTS, MAX_MIXES, ChannelMix
    modell = (EDIT / "mixModel.ts").read_text("utf-8")
    assert json.loads(re.search(r"MIX_FIELDS = (\[.*\]) as const", modell)[1]) == list(ChannelMix.model_fields)
    assert f"const CREATED_AT = /{CREATED_AT}/\n" in modell
    assert f"mixes: {MAX_MIXES}, mix_points: {MAX_MIX_POINTS:_}," in (EDIT / "limits.ts").read_text("utf-8")


KAPUTT = {
    "zu laut": {"gain_db": 24.1}, "zu leise": {"gain_db": -61}, "NaN": {"gain_db": float("nan")}, "Panorama": {"pan": 1.1}, "Anteil": {"sends": {"echo": 1.1}},
    "Effekt": {"effects": {"filter": {"freq": 1}}}, "Seitenkette": {"sidechain": {**KETTE, "amount_db": 49}}, "Kurve": {"automation": [{**KURVE, "param": "tempo"}]},
    "Kurve doppelt": {"automation": [KURVE, KURVE]}, "kein Zug": None, "Liste": [],
}


@pytest.mark.parametrize("wo", ["tracks", "groups"])
@pytest.mark.parametrize("zug", KAPUTT.values(), ids=KAPUTT.keys())
def test_kaputter_kanalzug_wird_abgelehnt(zug, wo):
    with pytest.raises(ValidationError):
        _lesen(_stand(**{wo: {"t": zug}}))


@pytest.mark.parametrize("teil", [
    {"id": ""}, {"id": "x" * 65}, {"name": "x" * 121}, {"created_at": "gestern"}, {"created_at": None}, {"tracks": None}, {"tracks": []}, {"tracks": {"": {}}}, {"tracks": {"x" * 65: {}}},
    {"groups": None}, {"master": None}, {"master": {"gain_db": 25}}, {"master": {"loudness_lufs": 1}}, {"master": {"limiter": {"ceiling_db": 1}}},
    {"master": {"automation": [{**KURVE, "param": "pan"}]}}, {"returns": None}, {"returns": {"echo": {"note": "1/3"}}}], ids=str)
def test_kaputter_stand_ist_422(client, auth_headers, teil):
    r = client.post(f"{P}/songs", json=_song(_stand(**teil)), headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"


@pytest.mark.parametrize("feld", ["created_at", "tracks", "groups", "master"])
def test_pflichtfelder(feld):
    stand = _stand()
    del stand[feld]
    with pytest.raises(ValidationError):
        _lesen(stand)


@pytest.mark.parametrize("mixes", [None, {}, "x", [None], [[]]], ids=str)
def test_mixes_ist_eine_liste_aus_staenden(client, auth_headers, mixes):
    assert client.post(f"{P}/songs", json={**_song(), "mixes": mixes}, headers=auth_headers).status_code == 422


def test_zwei_staende_mit_derselben_id():
    with pytest.raises(ValidationError, match="Zwei Mix-Stände haben dieselbe ID m1"):
        _lesen(_stand(), _stand(name="anderer"))


def _punkte(n: int, param="gain_db") -> dict:
    return {"automation": [{"param": param, "on": True, "points": [{"tick": i, "value": 0} for i in range(n)]}]}


def test_grenzen_mit_klarer_meldung():
    viele = [_stand(id=f"m{i}") for i in range(33)]
    assert len(_lesen(*viele[:32])["mixes"]) == 32
    with pytest.raises(ValidationError, match=r"Zu viele Mix-Stände: 33 \(höchstens 32\)"):
        _lesen(*viele)
    voll = [_stand(id=f"m{i}", tracks={"t": _punkte(10_000)}, groups={"g": _punkte(10_000)}, master={**LEER, **_punkte(10_000)}) for i in range(3)]
    voll.append(_stand(id="m9", tracks={"t": _punkte(9_999)}, master={**LEER, **_punkte(1)}))
    _lesen(*voll)           # zählt nicht zu den 50.000 Punkten des Songs selbst
    voll[-1]["groups"] = {"g": _punkte(1)}
    with pytest.raises(ValidationError, match=r"Zu viele Automations-Punkte in den Mix-Ständen: 100\.001 \(höchstens 100\.000\)"):
        _lesen(*voll)
    with pytest.raises(ValidationError, match=r"Zu viele Spuren in einem Mix-Stand: 65"):
        _lesen(_stand(tracks={f"t{i}": {} for i in range(65)}))
    with pytest.raises(ValidationError, match="zusammen zu groß"):
        _lesen(_stand(tracks={"t": {"sends": {"x" * 4_000_001: 1}}}))
