"""R2, Mix: Format und Ablage. Ein Vorschlag nennt nur, was sich ändert, und steht ganz in der Liste."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend import proposals, songs, storage
from backend.mix_changes import CONTROLS, MAX_CHANGES, fits, rounded
from backend.song_model_automation import GAIN_DB, PAN
from backend.song_model_fx import SEND_NAMES, SHARE
from conftest import MOD_PREFIX, PROJECT_ID

pytestmark = pytest.mark.usefixtures("client")
BASE = f"{MOD_PREFIX}/projects/{PROJECT_ID}/songs"


def values(**more) -> dict:
    """``reverb`` steht für ``sends.reverb``"""
    return {f"sends.{k}" if k in SEND_NAMES else k: {"before": v[0], "after": v[1]} for k, v in more.items()}


def change(id_: str | None = "t1", kind: str = "track", **more) -> dict:
    return {"kind": kind, "id": id_, "values": values(**(more or {"gain_db": (0, -6)}))}


def body(*changes: dict, **more) -> dict:
    return {"kind": "mix", "title": "Luftiger", "reason": "Der Bass deckt alles zu", "song_version": 1, "changes": list(changes), **more}


@pytest.fixture
def song() -> str:
    return songs.create(PROJECT_ID, {"title": "Probe", "tracks": [{"id": "t1"}]})["id"]


def test_life_of_a_mix(song, client, auth_headers):
    file = storage.songs_dir(PROJECT_ID) / song / "song.json"
    before, url = file.read_bytes(), f"{BASE}/{song}/proposals"
    all_of_it = [change(gain_db=(0, -6), pan=(0, 0.5), mute=(False, True), reverb=(0, 0.2), echo=(0.5, 0)), change("t1", "group"), change(None, "master", gain_db=(-1, 0))]
    made = proposals.create(PROJECT_ID, song, body(*all_of_it))[0]
    assert made["changes"] == all_of_it
    assert client.get(url, headers=auth_headers).json() == {"proposals": [made], "unreadable": 0} and client.get(f"{url}/{made['id']}", headers=auth_headers).json() == made
    for path, state in (("accept", "accepted"), ("restore", "open"), ("discard", "discarded")):
        answer = client.post(f"{url}/{made['id']}/{path}", headers=auth_headers).json()
        assert (answer["state"], answer["changed"], answer["changes"]) == (state, True, made["changes"])
    assert file.read_bytes() == before


NAN, INF = float("nan"), float("inf")


@pytest.mark.parametrize("changes", [
    [], [change(), change(pan=(0, 1))], [change(None, "master"), change(None, "master")], [{**change(), "values": {}}], [change(gain_db=(-6, -6))], [change(gain_db=(0, 0.04))],
    [change(mute=(True, True))], [change(gain_db=(0, GAIN_DB[1] + 1))], [change(gain_db=(GAIN_DB[0] - 1, 0))], [change(pan=(0, PAN[0] - 0.1))], [change(reverb=(0, SHARE[1] + 0.1))],
    [change(gain_db=(0, INF))], [change(gain_db=(0, NAN))], [change(gain_db=(NAN, 0))], [change(gain_db=(0, "-6"))], [change(gain_db=(0, True))], [change(mute=(0, 1))],
    [change(None, "master", pan=(0, 1))], [change(None, "master", mute=(False, True))], [change(solo=(False, True))], [change("t1", "master")], [change(None)], [change("")],
    [change(kind="bus")], [{**change(), "values": {"effects.eq.low.gain": {"before": 0, "after": 1}}}], [{**change(), "values": {"gain_db": {"after": 1}}}],
    [change(f"t{i}") for i in range(MAX_CHANGES + 1)], "t1", None])
def test_what_does_not_fit_is_not_stored(song, changes):
    with pytest.raises(ValueError):
        proposals.create(PROJECT_ID, song, body(changes=changes))
    assert proposals.listing(PROJECT_ID, song)["proposals"] == []


def test_the_largest_mix_fits_into_the_file(song):
    full = dict(gain_db=(-59.9, 23.9), pan=(-0.99, 0.99), mute=(False, True), reverb=(0.001, 0.999), echo=(0.001, 0.999))
    made = proposals.create(PROJECT_ID, song, body(*[change("🎵" * 60 + f"{i:04d}", **full) for i in range(MAX_CHANGES)]))[0]
    assert proposals.get(PROJECT_ID, song, made["id"]) == made
    assert (storage.songs_dir(PROJECT_ID) / song / "proposals" / f"{made['id']}.json").stat().st_size < proposals.MAX_BYTES // 4


def test_rounded_like_the_mixer_in_the_browser():
    cases = json.loads((Path(__file__).parent / "mix_rounding.json").read_text("utf-8"))
    assert {control for control, *_ in cases} == set(CONTROLS)
    for control, value, stored in cases:
        assert fits(control, value) and rounded(control, value) == stored and str(rounded(control, value)) != "-0.0", (control, value)
