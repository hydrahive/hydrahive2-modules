"""R2, Ablauf: Format und Ablage. Vorschläge mit Noten bleiben dabei, wie sie sind."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from backend import proposals, songs, storage
from backend.proposal_model import MAX_ORDER
from backend.song_model import SongIn
from conftest import MOD_PREFIX, PROJECT_ID

pytestmark = pytest.mark.usefixtures("client")
BASE = f"{MOD_PREFIX}/projects/{PROJECT_ID}/songs"
BAR = 1920
# Datei, wie Version 0.34.0 sie schreibt
OLD = {"id": "a" * 32, "state": "discarded", "kind": "beat", "title": "Alt", "reason": "", "target": {
    "track_id": "t1", "new_track": None, "transpose": 0, "velocity_offset": 0}, "tick_start": 0, "length": BAR, "pattern": {
    "name": "Alt", "kind": "drums", "length": BAR, "grid": {"steps": 16, "swing": 0.0}, "notes": [[0, 60, 36, 100]], "events": []},
    "song_version": 1, "origin": {"agent_id": "a", "agent": "Buddy", "session_id": "s", "user": "u", "created_at": "2026-12-24T10:00:00.000000Z"},
    "updated_at": "2026-12-24T11:00:00.000000Z"}


def then(id_: str, start: int, end: int, name: str = "") -> dict:
    return {"id": id_, "name": name, "tick_start": start * BAR, "tick_end": end * BAR}


def body(**more) -> dict:
    return {"kind": "arrangement", "title": "Kürzer", "reason": "Kommt schneller zum Refrain", "order": ["s2", "s1", "s2"], "song_version": 1,
            "sections": [then("s1", 0, 4, " Vers\u200b "), then("s2", 4, 8)], **more}


@pytest.fixture
def song() -> str:
    return songs.create(PROJECT_ID, {"title": "Probe", "tracks": [{"id": "t1", "kind": "midi"}]})["id"]


def put(song: str, **more) -> dict:
    return proposals.create(PROJECT_ID, song, body(**more))[0]


def test_life_of_an_arrangement(song, client, auth_headers):
    file = storage.songs_dir(PROJECT_ID) / song / "song.json"
    before, made = file.read_bytes(), put(song)
    assert (made["order"], made["sections"][0]) == (["s2", "s1", "s2"], then("s1", 0, 4, " Vers\u200b "))
    url = f"{BASE}/{song}/proposals"
    listed = client.get(url, headers=auth_headers).json()
    assert listed == {"proposals": [made], "unreadable": 0} and client.get(f"{url}/{made['id']}", headers=auth_headers).json() == made
    for path, state in (("accept", "accepted"), ("restore", "open"), ("discard", "discarded")):
        answer = client.post(f"{url}/{made['id']}/{path}", headers=auth_headers).json()
        assert (answer["state"], answer["changed"], answer["order"]) == (state, True, made["order"])
    assert file.read_bytes() == before


def test_old_files_stay_valid_next_to_the_new_kind(song):
    new = put(song)
    file = storage.songs_dir(PROJECT_ID) / song / "proposals" / f"{OLD['id']}.json"
    file.write_text(json.dumps(OLD), "utf-8")
    assert proposals.get(PROJECT_ID, song, OLD["id"]) == OLD
    listed = proposals.listing(PROJECT_ID, song)
    assert listed["unreadable"] == 0 and [p["id"] for p in listed["proposals"]] == [new["id"], OLD["id"]]
    brief = listed["proposals"][1]
    assert "pattern" not in brief and (brief["notes"], brief["pattern_length"], brief["target"]) == (1, BAR, OLD["target"])


@pytest.mark.parametrize("wrong", [
    {"order": []}, {"order": ["s1", "s2"]}, {"order": ["s3"]}, {"order": ["s2"] * (MAX_ORDER + 1)}, {"order": "s2"}, {"order": [["s2"]]}, {"sections": []},
    {"sections": [then("s1", 0, 4), then("s1", 4, 8)], "order": ["s1"]}, {"sections": [then("s1", 0, 5), then("s2", 4, 8)]},
    {"sections": [then("s2", 4, 8), then("s1", 0, 4)]}, {"sections": [then("s1", 4, 4), then("s2", 4, 8)]}, {"sections": [then("s1", 0, 4, "x" * 81), then("s2", 4, 8)]},
    {"sections": [then("s1", 0, 4), then("s2", 4, 10**9)]}, {"kind": "arrange"}, {"kind": ["arrangement"]}, {"kind": "bass"}, {"title": " "}],
    ids=["empty", "same", "unknown", "many", "text", "nested", "none", "twice", "overlap", "unsorted", "no length", "name", "far", "kind", "kinds", "notes", "title"])
def test_what_does_not_fit_is_not_stored(song, wrong):
    with pytest.raises(ValueError):
        put(song, **wrong)
    assert proposals.listing(PROJECT_ID, song)["proposals"] == []


def test_both_kinds_share_the_limit(song):
    for _ in range(proposals.MAX_OPEN - 1):
        put(song)
    assert proposals.create(PROJECT_ID, song, {k: OLD[k] for k in ("kind", "title", "target", "tick_start", "length", "pattern", "song_version")})[1] == proposals.MAX_OPEN
    with pytest.raises(proposals.ProposalsFull):
        put(song)


def test_the_limit_is_the_same_everywhere():
    limits = (Path(__file__).parents[1] / "frontend/edit/limits.ts").read_text("utf-8")
    assert re.search(rf"\bsections: {MAX_ORDER},", limits)
    assert any(getattr(m, "max_length", None) == MAX_ORDER for m in SongIn.model_fields["sections"].metadata)
    many = [then(f"s{i}", i, i + 1) for i in range(MAX_ORDER)]
    assert len(proposals.checked({**body(sections=many, order=["s1"] * MAX_ORDER), "id": "x", "origin": {"created_at": ""}, "updated_at": ""})["order"]) == MAX_ORDER
