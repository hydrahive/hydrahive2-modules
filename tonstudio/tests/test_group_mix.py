"""Lautstärke und Panorama einer Gruppe (``groups[].gain_db``, ``pan``): Format, Grenzen, alte Songs (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import copy
import json

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"


def _mit(**gruppe) -> dict:
    return {"tracks": [{"id": "t1", "kind": "midi", "group": "g1"}], "groups": [{"id": "g1", "name": "Band", **gruppe}]}


def _gruppe(**felder) -> dict:
    from backend.song_model import SongIn
    return SongIn.model_validate(_mit(**felder)).model_dump(mode="json")["groups"][0]


def test_speichern_aendern_und_alter_stand(ws):
    from backend import songs
    s = songs.create(PROJECT_ID, _mit(gain_db=-7.5, pan=0.25))
    gelesen = songs.get(PROJECT_ID, s["id"])
    assert gelesen == s and gelesen["groups"][0] == {
        "id": "g1", "name": "Band", "color": None, "mute": False, "solo": False, "gain_db": -7.5, "pan": 0.25}
    assert songs.save(PROJECT_ID, s["id"], gelesen, expected_version=1)["version"] == 1
    neu = copy.deepcopy(gelesen)
    neu["groups"][0].update(gain_db=3, pan=0)
    s2 = songs.save(PROJECT_ID, s["id"], neu, expected_version=1)
    assert s2["version"] == 2 and s2["groups"][0]["gain_db"] == 3 and "pan" not in s2["groups"][0]
    assert songs.restore_version(PROJECT_ID, s["id"], 1, expected_version=2)["groups"] == s["groups"]


def test_alter_song_bleibt_byte_fuer_byte_gleich(ws):
    from backend import songs
    s = songs.create(PROJECT_ID, _mit())
    assert set(s["groups"][0]) == {"id", "name", "color", "mute", "solo"}
    null = copy.deepcopy(s)
    null["groups"][0].update(gain_db=0, pan=0)
    assert json.dumps(songs.save(PROJECT_ID, s["id"], null, expected_version=1)) == json.dumps(s), "kein neuer Stand"


@pytest.mark.parametrize("wert", [{"gain_db": -60}, {"gain_db": 24}, {"gain_db": -0.1}, {"pan": -1}, {"pan": 1}])
def test_grenzwerte_gelten_noch(wert):
    assert _gruppe(**wert).items() >= wert.items()


@pytest.mark.parametrize("wert", [
    {"gain_db": -60.1}, {"gain_db": 24.1}, {"pan": -1.01}, {"pan": 1.01},
    *({feld: wert} for feld in ("gain_db", "pan") for wert in (None, "laut", float("nan"), float("inf")))], ids=str)
def test_falsche_werte_werden_abgelehnt(wert, client, auth_headers):
    with pytest.raises(ValidationError, match="groups"):
        _gruppe(**wert)
    r = client.post(f"{P}/songs", content=json.dumps(_mit(**wert)), headers={**auth_headers, "content-type": "application/json"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"
