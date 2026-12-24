"""J2: Effekte je Spur und Gruppe, Hall und Echo des Songs – Format, Grenzen, alte Songs (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
MODELL = Path(__file__).resolve().parents[1] / "frontend" / "edit" / "effectModel.ts"
KOMPRESSOR = {"on": True, "threshold_db": -30, "ratio": 8, "attack_ms": 5, "release_ms": 80, "gain_db": 6}


def _teile() -> dict:
    from backend import song_model_fx as fx
    return {"filter": fx.FilterFx, "low": fx.LowBand, "low_mid": fx.LowMidBand, "high_mid": fx.HighMidBand, "high": fx.HighBand,
            "compressor": fx.CompressorFx, "distortion": fx.DistortionFx, "chorus": fx.ChorusFx, "reverb": fx.ReverbFx, "echo": fx.EchoFx}


def _grenzen(klasse) -> dict[str, tuple]:
    return {name: (next(m.ge for m in f.metadata if hasattr(m, "ge")), next(m.le for m in f.metadata if hasattr(m, "le")), f.default)
            for name, f in klasse.model_fields.items() if f.annotation is float}


def _song(effects=None, sends=None, returns=None, wo="audio") -> dict:
    felder = {k: v for k, v in (("effects", effects), ("sends", sends)) if v is not None}
    spur = {"id": "t", "kind": "midi" if wo == "midi" else "audio", **({"group": "g"} if wo == "gruppe" else felder)}
    out = {"tracks": [spur], **({"returns": returns} if returns is not None else {})}
    return out | ({"groups": [{"id": "g", **felder}]} if wo == "gruppe" else {})


def _lesen(**teile) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(_song(**teile)).model_dump(mode="json")


def _zug(song: dict, wo: str) -> dict:
    return song["groups"][0] if wo == "gruppe" else song["tracks"][0]


def test_grenzen_und_grundwerte_im_browser_gleich():
    text = MODELL.read_text("utf-8").split("export const RANGES = {")[1].split("} as const")[0]
    browser = {name: {f: tuple(map(float, z.split(","))) for f, z in re.findall(r"(\w+): \[([^\]]+)\]", felder)}
               for name, felder in re.findall(r"^  (\w+): \{(.*)\},$", text, re.M)}
    assert browser == {name: _grenzen(klasse) for name, klasse in _teile().items()}


@pytest.mark.parametrize("wo", ["midi", "audio", "gruppe"])
def test_speichern_aendern_und_alter_stand(ws, wo):
    from backend import songs
    s = songs.create(PROJECT_ID, _song({"compressor": KOMPRESSOR, "eq": {"on": True, "high": {"freq": 9000, "gain_db": 3}}}, {"reverb": 0.3}, {"echo": {"note": "1/4d", "feedback": 0.95}}, wo))
    zug = _zug(s, wo)
    assert songs.get(PROJECT_ID, s["id"]) == s and zug["effects"]["compressor"] == KOMPRESSOR and zug["sends"] == {"reverb": 0.3}
    assert list(zug["effects"]) == ["eq", "compressor"] and zug["effects"]["eq"]["low"] == {"freq": 100, "gain_db": 0}
    assert s["returns"] == {"echo": {"note": "1/4d", "feedback": 0.95, "damping_hz": 4000, "ping_pong": False, "gain_db": 0}}
    assert songs.save(PROJECT_ID, s["id"], s, expected_version=1)["version"] == 1
    neu = copy.deepcopy(s)
    del _zug(neu, wo)["effects"], neu["returns"]
    s2 = songs.save(PROJECT_ID, s["id"], neu, expected_version=1)
    assert s2["version"] == 2 and "effects" not in _zug(s2, wo) and "returns" not in s2
    alt = songs.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)
    assert _zug(alt, wo) == zug and alt["returns"] == s["returns"]


@pytest.mark.parametrize("wo", ["midi", "audio", "gruppe"])
def test_alter_song_bleibt_byte_fuer_byte_gleich(ws, wo):
    from backend import songs
    s = songs.create(PROJECT_ID, _song(wo=wo))
    assert "effects" not in json.dumps(s) and "returns" not in s and ("sends" not in s["groups"][0] if wo == "gruppe" else s["tracks"][0]["sends"] == {})
    grund = copy.deepcopy(s)
    _zug(grund, wo).update(effects={"filter": {}, "eq": {"on": False, "low": {}}, "chorus": {"mix": 0.5}}, sends={"reverb": 0, "echo": 0})
    grund["returns"] = {"reverb": {"length_s": 2}, "echo": {}}
    assert json.dumps(songs.save(PROJECT_ID, s["id"], grund, expected_version=1)) == json.dumps(s), "kein neuer Stand"


def test_ausgeschaltet_behaelt_seine_werte():
    assert _lesen(effects={"filter": {"on": False, "freq": 300}})["tracks"][0]["effects"]["filter"] == {"on": False, "type": "lowpass", "freq": 300, "q": 0.71}
    assert _lesen(sends={"alt": 7})["tracks"][0]["sends"] == {"alt": 7}, "unbekannte Namen aus älteren Songs bleiben"


def _setzen(teil: str, feld: str, wert) -> dict:
    if teil in ("reverb", "echo"):
        return {"returns": {teil: {feld: wert}}}
    return {"effects": {"eq": {teil: {feld: wert}}} if teil in ("low", "low_mid", "high_mid", "high") else {teil: {feld: wert}}}


@pytest.mark.parametrize("teil", ["filter", "low", "low_mid", "high_mid", "high", "compressor", "distortion", "chorus", "reverb", "echo"])
def test_grenzen(teil):
    for feld, (unten, oben, _) in _grenzen(_teile()[teil]).items():
        for wert in (unten, oben):
            _lesen(**_setzen(teil, feld, wert))
        for wert in (unten - 0.01, oben + 0.01, float("nan"), float("inf"), None, "laut"):
            with pytest.raises(ValidationError):
                _lesen(**_setzen(teil, feld, wert))


@pytest.mark.parametrize("teile", [
    {"effects": None}, {"effects": []}, {"effects": {"filter": None}}, {"effects": {"filter": {"type": "notch"}}}, {"effects": {"eq": {"on": 1}}},
    {"returns": {"echo": {"note": "1/3"}}}, {"returns": {"echo": {"ping_pong": "ja"}}}, {"returns": []}, {"sends": {"reverb": 1.01}}, {"sends": {"echo": -0.1}}, {"sends": {"echo": None}}], ids=str)
@pytest.mark.parametrize("wo", ["midi", "gruppe"])
def test_falsche_form_wird_abgelehnt(client, auth_headers, teile, wo):
    song = _song(wo=wo)
    _zug(song, wo).update({k: v for k, v in teile.items() if k != "returns"})
    song.update({k: v for k, v in teile.items() if k == "returns"})
    r = client.post(f"{P}/songs", json=song, headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"
