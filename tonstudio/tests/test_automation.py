"""J4: Automations-Kurven je Spur, Gruppe und Summe – Format, Grenzen, alte Songs (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
EDIT = Path(__file__).resolve().parents[1] / "frontend" / "edit"
ORTE = ["midi", "audio", "gruppe", "summe"]


def _kurve(param="gain_db", punkte=((0, -6), (960, 0, True), (1920, -3)), on=True) -> dict:
    return {"param": param, "on": on, "points": [{"tick": p[0], "value": p[1], **({"hold": True} if len(p) > 2 else {})} for p in punkte]}


def _song(kurven=None, wo="midi") -> dict:
    feld = {} if kurven is None else {"automation": kurven}
    spur = {"id": "t", "kind": "audio" if wo == "audio" else "midi", **({"group": "g"} if wo == "gruppe" else feld if wo != "summe" else {})}
    return {"tracks": [spur], **({"groups": [{"id": "g", **feld}]} if wo == "gruppe" else {}), **({"master": feld} if wo == "summe" else {})}


def _zug(song: dict, wo: str) -> dict:
    return song["master"] if wo == "summe" else song["groups"][0] if wo == "gruppe" else song["tracks"][0]


def _lesen(kurven, wo="midi") -> list:
    from backend.song_model import SongIn
    return _zug(SongIn.model_validate(_song(kurven, wo)).model_dump(mode="json"), wo).get("automation")


def test_regler_und_grenzen_im_browser_gleich():
    """automationModel.test.ts vergleicht die Tabelle des Browsers mit derselben Datei."""
    from backend.song_model_automation import MAX_AUTOMATION_POINTS, MAX_CURVE_POINTS, PARAMS
    datei = json.loads((EDIT / "automationParams.fixture.json").read_text("utf-8"))
    assert {k: list(v) for k, v in PARAMS.items()} == datei and len(datei) == 28
    assert datei["effects.eq.low_mid.q"] == [0.1, 18] and datei["effects.compressor.ratio"] == [1, 20] and datei["sends.echo"] == [0, 1]
    assert f"curve: {MAX_CURVE_POINTS:_}, automation: {MAX_AUTOMATION_POINTS:_}," in (EDIT / "limits.ts").read_text("utf-8")


@pytest.mark.parametrize("wo", ORTE)
def test_speichern_aendern_und_alter_stand(ws, wo):
    from backend import songs
    kurven = [_kurve()] if wo == "summe" else [_kurve(), _kurve("effects.eq.low.freq", ((0, 20), (5, 20_000)), on=False)]
    s = songs.create(PROJECT_ID, _song(kurven, wo))
    assert songs.get(PROJECT_ID, s["id"]) == s and _zug(s, wo)["automation"] == kurven
    assert songs.save(PROJECT_ID, s["id"], s, expected_version=1)["version"] == 1, "unverändert"
    neu = copy.deepcopy(s)
    _zug(neu, wo)["automation"] = []
    s2 = songs.save(PROJECT_ID, s["id"], neu, expected_version=1)
    assert s2["version"] == 2 and _zug(s2, wo).get("automation", "fehlt") == ("fehlt" if wo in ("gruppe", "summe") else [])
    assert _zug(songs.restore_version(PROJECT_ID, s["id"], 1, expected_version=2), wo)["automation"] == kurven


@pytest.mark.parametrize("wo", ORTE)
def test_alter_song_bleibt_byte_fuer_byte_gleich(ws, wo):
    from backend import songs
    s = songs.create(PROJECT_ID, _song(wo=wo))
    assert json.dumps(s).count('"automation"') == 1 and s["tracks"][0]["automation"] == []
    leer = copy.deepcopy(s)
    _zug(leer, wo)["automation"] = []
    assert json.dumps(songs.save(PROJECT_ID, s["id"], leer, expected_version=1)) == json.dumps(s), "kein neuer Stand"


@pytest.mark.parametrize("fremd", [{"x": 1}, {"param": "gain_db", "points": [[0, -6.0]]}, {"param": "volume", "on": True}, {}], ids=str)
def test_eintraege_von_frueher_verhindern_das_laden_nicht(ws, fremd):
    """Die freie Liste hatte nie eine Wirkung: Was keine Kurve ist, fällt beim Lesen weg, die Version davor behält es."""
    from backend import songs, storage
    s = songs.create(PROJECT_ID, _song([_kurve()]))
    datei = storage.songs_dir(PROJECT_ID) / s["id"] / "song.json"
    alt = copy.deepcopy(s)
    alt["tracks"][0]["automation"].insert(0, fremd)
    storage.write_json(datei, alt)
    gelesen = songs.get(PROJECT_ID, s["id"])
    assert gelesen == s
    s2 = songs.save(PROJECT_ID, s["id"], gelesen | {"title": "Neu"}, expected_version=1)
    assert s2["tracks"][0]["automation"] == [_kurve()]
    assert json.loads((datei.parent / "versions" / "1.json").read_text())["tracks"][0]["automation"][0] == fremd
    assert songs.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)["tracks"][0]["automation"] == [_kurve()]


def test_jeder_regler_bis_an_seine_grenzen():
    from backend.song_model_automation import PARAMS
    for param, (unten, oben) in PARAMS.items():
        assert _lesen([_kurve(param, ((0, unten), (1, oben)))])[0]["points"][1]["value"] == oben
        for wert in (unten - 0.01, oben + 0.01, float("nan"), float("inf"), None, "laut"):
            with pytest.raises(ValidationError):
                _lesen([_kurve(param, ((0, wert),))])


def test_hold_steht_nur_da_wenn_es_gilt():
    k = _kurve()
    k["points"][0]["hold"] = False
    assert _lesen([k]) == [_kurve()]


@pytest.mark.parametrize(("kurven", "meldung"), [
    ([_kurve("mute")], "nicht bewegen: mute"), ([_kurve("effects.eq.gain_db")], "nicht bewegen"), ([_kurve(punkte=())], "keinen Punkt"),
    ([_kurve(), _kurve()], "denselben Regler: gain_db"), ([_kurve(punkte=((5, 0), (5, 1)))], "aufsteigend"), ([_kurve(punkte=((5, 0), (4, 1)))], "aufsteigend"),
    ([_kurve(punkte=((0, 25),))], "zwischen -60 und 24"), ([_kurve(on=1)], "automation"), ([_kurve(punkte=((-1, 0),))], "automation"), ([_kurve(punkte=((0.5, 0),))], "automation"),
    ([_kurve(punkte=[(i, 0) for i in range(10_001)])], "Zu viele Punkte in einer Automations-Kurve: 10.001 (höchstens 10.000)"), ("x", "automation"), ([0], "automation")],
    ids=lambda x: str(x)[:50])
@pytest.mark.parametrize("wo", ["midi", "gruppe"])
def test_falsche_kurven_werden_mit_klarer_meldung_abgelehnt(client, auth_headers, kurven, meldung, wo):
    r = client.post(f"{P}/songs", json=_song(kurven, wo), headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"
    assert meldung in r.json()["detail"]["params"]["message"]


def test_die_summe_bewegt_nur_ihre_lautstaerke():
    assert _lesen([_kurve()], "summe") == [_kurve()]
    with pytest.raises(ValidationError):
        _lesen([_kurve("pan", ((0, 0),))], "summe")


def test_grenze_je_song_zaehlt_spuren_gruppen_und_summe():
    from backend.song_model import SongIn
    voll = _kurve(punkte=[(i, 0) for i in range(10_000)])
    song = {"tracks": [{"id": f"t{i}", "group": "g", "automation": [voll]} for i in range(3)], "groups": [{"id": "g", "automation": [voll]}], "master": {"automation": [voll]}}
    SongIn.model_validate(song)
    song["tracks"].append({"id": "t9", "group": "g", "automation": [_kurve("pan", ((0, 0),))]})
    with pytest.raises(ValidationError, match=r"Zu viele Automations-Punkte: 50\.001 \(höchstens 50\.000\)"):
        SongIn.model_validate(song)
