"""J3: Seitenkette je Spur und Gruppe, Limiter der Summe – Format, Grenzen, alte Songs (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
MODELL = Path(__file__).resolve().parents[1] / "frontend" / "edit" / "dynamicsModel.ts"
KETTE = {"on": True, "source": "kick", "pitch": 36, "amount_db": 18, "attack_ms": 2, "release_ms": 300}
LIMITER = {"on": True, "ceiling_db": -3, "release_ms": 50}
ORTE = ["midi", "audio", "gruppe"]


def _song(kette=None, limiter=None, wo="midi") -> dict:
    felder = {} if kette is None else {"sidechain": kette}
    spur = {"id": "t", "kind": "audio" if wo == "audio" else "midi", **({"group": "g"} if wo == "gruppe" else felder)}
    out = {"tracks": [{"id": "kick", "kind": "midi"}, spur]}
    if wo == "gruppe":
        out["groups"] = [{"id": "g", **felder}]
    return out | ({} if limiter is None else {"master": {"limiter": limiter}})


def _zug(song: dict, wo: str) -> dict:
    return song["groups"][0] if wo == "gruppe" else song["tracks"][1]


def _lesen(**teile) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(_song(**teile)).model_dump(mode="json")


def _grenzen(klasse) -> dict[str, tuple]:
    return {name: (next(m.ge for m in f.metadata if hasattr(m, "ge")), next(m.le for m in f.metadata if hasattr(m, "le")), f.default)
            for name, f in klasse.model_fields.items() if f.annotation is float}


def _teile() -> dict:
    from backend import song_model_dynamics as d
    return {"sidechain": d.Sidechain, "limiter": d.Limiter}


def test_grenzen_und_grundwerte_im_browser_gleich():
    text = MODELL.read_text("utf-8")
    block = text.split("export const DYNAMICS = {")[1].split("} as const")[0]
    browser = {name: {f: tuple(map(float, z.split(","))) for f, z in re.findall(r"(\w+): \[([^\]]+)\]", felder)}
               for name, felder in re.findall(r"^  (\w+): \{(.*)\},$", block, re.M)}
    assert browser == {name: _grenzen(klasse) for name, klasse in _teile().items()}
    for name, klasse in _teile().items():
        grund = re.search(rf"export const {name.upper()}: \w+ = (\{{.*\}})", text)[1]
        assert json.loads(re.sub(r"(\w+):", r'"\1":', grund)) == {f: getattr(klasse(), f) for f in klasse.model_fields}


@pytest.mark.parametrize("wo", ORTE)
def test_speichern_aendern_und_alter_stand(ws, wo):
    from backend import songs
    s = songs.create(PROJECT_ID, _song(KETTE, LIMITER, wo))
    assert songs.get(PROJECT_ID, s["id"]) == s and _zug(s, wo)["sidechain"] == KETTE and s["master"]["limiter"] == LIMITER
    neu = copy.deepcopy(s)
    del _zug(neu, wo)["sidechain"], neu["master"]["limiter"]
    s2 = songs.save(PROJECT_ID, s["id"], neu, expected_version=1)
    assert s2["version"] == 2 and "sidechain" not in _zug(s2, wo) and s2["master"] == {"gain_db": 0, "loudness_lufs": -14}
    alt = songs.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)
    assert _zug(alt, wo)["sidechain"] == KETTE and alt["master"]["limiter"] == LIMITER


@pytest.mark.parametrize("wo", ORTE)
def test_alter_song_bleibt_byte_fuer_byte_gleich(ws, wo):
    from backend import songs
    s = songs.create(PROJECT_ID, _song(wo=wo))
    assert "sidechain" not in json.dumps(s) and "limiter" not in json.dumps(s)
    grund = copy.deepcopy(s)
    _zug(grund, wo)["sidechain"] = {"on": False, "source": None, "amount_db": 12}
    grund["master"]["limiter"] = {}
    assert json.dumps(songs.save(PROJECT_ID, s["id"], grund, expected_version=1)) == json.dumps(s), "kein neuer Stand"


@pytest.mark.parametrize("wo", ORTE)
def test_ausloeser_geloescht_laesst_sich_speichern(client, auth_headers, wo):
    song = _song(KETTE, wo=wo)
    del song["tracks"][0]
    r = client.post(f"{P}/songs", json=song, headers=auth_headers)
    assert r.status_code in (200, 201), r.text
    assert json.dumps(r.json()).count('"source": "kick"') == 1


def test_ausgeschaltet_behaelt_seine_werte():
    assert _lesen(kette=KETTE | {"on": False})["tracks"][1]["sidechain"] == KETTE | {"on": False}
    assert _lesen(limiter={"ceiling_db": -6})["master"]["limiter"] == {"on": False, "ceiling_db": -6, "release_ms": 100}


@pytest.mark.parametrize("teil", ["sidechain", "limiter"])
def test_grenzen(teil):
    setzen = (lambda w: {"kette": w}) if teil == "sidechain" else (lambda w: {"limiter": w})
    for feld, (unten, oben, _) in _grenzen(_teile()[teil]).items():
        for wert in (unten, oben):
            _lesen(**setzen({feld: wert}))
        for wert in (unten - 0.01, oben + 0.01, float("nan"), None, "laut"):
            with pytest.raises(ValidationError):
                _lesen(**setzen({feld: wert}))


@pytest.mark.parametrize("kette", [
    None, [], {"on": 1}, {"source": ""}, {"source": "x" * 65}, {"source": 3}, {"pitch": -1}, {"pitch": 128}, {"pitch": 36.5}, {"pitch": True}], ids=str)
@pytest.mark.parametrize("wo", ["midi", "gruppe"])
def test_falsche_form_wird_abgelehnt(client, auth_headers, kette, wo):
    song = _song(wo=wo)
    _zug(song, wo)["sidechain"] = kette
    r = client.post(f"{P}/songs", json=song, headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"
