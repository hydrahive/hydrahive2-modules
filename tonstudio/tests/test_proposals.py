"""R2: Ablage der Vorschläge und ihre Routen. Der Song selbst darf sich dabei nie ändern."""
from __future__ import annotations

import json
import os
from concurrent.futures import ThreadPoolExecutor

import pytest

from backend import proposals, songs, storage
from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

pytestmark = pytest.mark.usefixtures("client")
BASE = f"{MOD_PREFIX}/projects/{PROJECT_ID}/songs"


@pytest.fixture
def song() -> str:
    return songs.create(PROJECT_ID, {"title": "Probe", "tracks": [{"id": "t1", "kind": "midi", "name": "Bass"}]})["id"]


def body(**more) -> dict:
    return {"kind": "bass", "title": "Linie", "reason": "Passt", "target": {"track_id": "t1"}, "tick_start": 1920, "length": 3840,
            "pattern": {"name": "Linie", "length": 1920, "notes": [[0, 480, 40, 90], [960, 240, 43, 80, {"p": 0.5}]]},
            "song_version": 1, "origin": {"agent": "Buddy", "user": "testuser"}, **more}


def put(song: str, **more) -> str:
    return proposals.create(PROJECT_ID, song, body(**more))[0]["id"]


def folder(song: str):
    return storage.songs_dir(PROJECT_ID) / song


@pytest.fixture
def call(client, auth_headers, song):
    def run(method: str, path: str = "", headers: dict | None = None):
        r = client.request(method, f"{BASE}/{song}/proposals{path}", headers=headers or auth_headers)
        return r.status_code, r.json()
    return run


def code(answer: dict) -> str:
    return json.dumps(answer)


def test_life_of_a_proposal_leaves_the_song_alone(song, call):
    songs.save(PROJECT_ID, song, {**songs.get(PROJECT_ID, song), "title": "Zwei"}, expected_version=1)
    files = [folder(song) / "song.json", *(folder(song) / "versions").iterdir()]
    before = {f: f.read_bytes() for f in files}
    pid = put(song)
    status, listed = call("GET")
    assert (status, listed["unreadable"], [p["id"] for p in listed["proposals"]]) == (200, 0, [pid])
    assert (listed["proposals"][0]["notes"], listed["proposals"][0]["pattern_length"]) == (2, 1920) and "pattern" not in listed["proposals"][0]
    assert call("GET", f"/{pid}")[1]["pattern"]["notes"] == [[0, 480, 40, 90], [960, 240, 43, 80, {"p": 0.5}]]
    steps = [("accept", "accepted", True), ("accept", "accepted", False), ("restore", "open", True), ("discard", "discarded", True),
             ("discard", "discarded", False), ("restore", "open", True), ("restore", "open", False)]
    for path, state, changed in steps:
        status, answer = call("POST", f"/{pid}/{path}")
        assert (status, answer["state"], answer["changed"]) == (200, state, changed), path
    assert {f: f.read_bytes() for f in files} == before and len(list((folder(song) / "versions").iterdir())) == len(files) - 1


def test_an_old_view_cannot_overrule_a_decision(song, call):
    pid = put(song)
    call("POST", f"/{pid}/discard")
    status, answer = call("POST", f"/{pid}/accept")
    assert status == 409 and "proposal_state" in code(answer) and "discarded" in code(answer)
    assert call("GET", f"/{pid}")[1]["state"] == "discarded"


def test_limits(song, call):
    ids = [put(song) for _ in range(proposals.MAX_OPEN)]
    with pytest.raises(proposals.ProposalsFull):
        put(song)
    call("POST", f"/{ids[0]}/discard")
    put(song)
    status, answer = call("POST", f"/{ids[0]}/restore")
    assert status == 409 and "proposals_full" in code(answer) and call("GET", f"/{ids[0]}")[1]["state"] == "discarded"


def test_only_the_oldest_closed_ones_disappear(song, call, monkeypatch):
    monkeypatch.setattr(proposals, "MAX_CLOSED", 3)
    keep = put(song)
    ids = [put(song) for _ in range(5)]
    for pid in ids:
        assert call("POST", f"/{pid}/discard")[0] == 200
    assert {p["id"] for p in call("GET")[1]["proposals"]} == {keep, *ids[2:]}
    assert call("GET", f"/{ids[0]}")[0] == 404


@pytest.mark.parametrize("wrong", [
    {"kind": "mix"}, {"title": " \u200b"}, {"title": "x" * 121}, {"reason": "x" * 1001}, {"target": {}},
    {"target": {"track_id": "t1", "new_track": {"name": "Neu"}}}, {"length": 1919}, {"tick_start": 10**9}, {"tick_start": -1},
    {"pattern": {"length": 1920, "notes": []}}, {"pattern": {"length": 1920, "notes": [[1920, 1, 40, 90]]}},
    {"pattern": {"length": 1920, "notes": [[0, 1, 128, 90]]}}, {"pattern": {"length": 1920, "notes": [[0, 1, 40, 90]] * 5001}},
    {"pattern": {"length": 1920, "notes": [[0, 1, 40, 90]], "events": [[0, "cc", 7, 1]]}}])
def test_what_does_not_fit_is_not_stored(song, wrong):
    with pytest.raises(ValueError):
        put(song, **wrong)
    assert proposals.listing(PROJECT_ID, song)["proposals"] == []


def test_rights_and_unknown_ids(client, other_headers, song, call):
    pid = put(song)
    for method, path in (("GET", ""), ("GET", f"/{pid}"), *(("POST", f"/{pid}/{x}") for x in ("accept", "discard", "restore"))):
        assert call(method, path, other_headers)[0] == 404
        assert client.request(method, f"{BASE}/{song}/proposals{path}").status_code == 401
    foreign = songs.create(OTHER_PROJECT_ID, {"title": "Fremd"})["id"]
    assert client.get(f"{BASE}/{foreign}/proposals", headers=other_headers).status_code == 404
    for wrong in ("0" * 32, "..", "song", pid.upper() + "x"):
        assert call("POST", f"/{wrong}/accept")[0] == 404
    assert call("GET", f"/{pid}")[1]["state"] == "open"


def test_trash_takes_them_along(song, call):
    pid = put(song)
    assert songs.trash(PROJECT_ID, song)
    assert call("GET")[0] == call("POST", f"/{pid}/accept")[0] == 404 and proposals.create(PROJECT_ID, song, body()) is None
    songs.restore(PROJECT_ID, song)
    assert [p["id"] for p in call("GET")[1]["proposals"]] == [pid]


@pytest.mark.parametrize("content", [b"", b"{", b"[]", b"null", b"\xff\xfe", b"[" * 100_000, b"{}", b" " * (proposals.MAX_BYTES + 1)],
                         ids=["empty", "cut", "list", "null", "bytes", "deep", "nothing", "huge"])
def test_a_broken_file_does_not_hide_the_others(song, call, content):
    good, bad = put(song), put(song)
    (folder(song) / "proposals" / f"{bad}.json").write_bytes(content)
    status, listed = call("GET")
    assert (status, listed["unreadable"], [p["id"] for p in listed["proposals"]]) == (200, 1, [good])
    status, answer = call("POST", f"/{bad}/accept")
    assert status == 422 and "proposal_unreadable" in code(answer) and (folder(song) / "proposals" / f"{bad}.json").read_bytes() == content


def test_links_are_not_followed(song, call, tmp_path):
    outside = tmp_path / "fremd"
    outside.mkdir()
    secret = outside / f"{'a' * 32}.json"
    secret.write_text(json.dumps({"title": "geheim"}))
    good = put(song)
    (folder(song) / "proposals" / secret.name).symlink_to(secret)
    status, listed = call("GET")
    assert (status, listed["unreadable"], [p["id"] for p in listed["proposals"]]) == (200, 1, [good]) and "geheim" not in code(listed)
    os.rename(folder(song) / "proposals", tmp_path / "weg")
    (folder(song) / "proposals").symlink_to(outside)
    status, answer = call("GET")
    assert status == 422 and "geheim" not in code(answer)
    with pytest.raises(proposals.ProposalsUnreadable):
        put(song)
    assert [f.name for f in outside.iterdir()] == [secret.name] and secret.read_text() == '{"title": "geheim"}'


def test_at_the_same_time(song, call):
    def one(_):
        try:
            return put(song)
        except proposals.ProposalsFull:
            return None
    with ThreadPoolExecutor(12) as pool:
        made = [x for x in pool.map(one, range(40)) if x]
        assert len(made) == len(set(made)) == proposals.MAX_OPEN
        answers = list(pool.map(lambda i: call("POST", f"/{made[0]}/{('accept', 'discard')[i % 2]}"), range(10)))
    assert sum(a.get("changed") is True for _, a in answers) == 1
    assert {s for s, _ in answers} == {200, 409}


def test_unchanged_files_are_checked_once(song, call, monkeypatch):
    ids = [put(song) for _ in range(6)]
    call("GET")
    parse, seen = proposals._parse, []
    monkeypatch.setattr(proposals, "_parse", lambda file, pid: seen.append(pid) or parse(file, pid))
    assert len(call("GET")[1]["proposals"]) == 6 and seen == []
    call("POST", f"/{ids[0]}/discard")
    states = {p["id"]: p["state"] for p in call("GET")[1]["proposals"]}
    assert states == {**dict.fromkeys(ids, "open"), ids[0]: "discarded"} and set(seen) == {ids[0]}
    # Von außen geändert, gleich lang und in derselben Datei: Es gilt der neue Inhalt.
    file = folder(song) / "proposals" / f"{ids[1]}.json"
    file.write_bytes(file.read_bytes().replace(b"Passt", b"Neuer"))
    assert {p["id"]: p["reason"] for p in call("GET")[1]["proposals"]}[ids[1]] == "Neuer"
    file.write_bytes(b"{")
    assert call("GET")[1]["unreadable"] == 1


def test_known_briefs_stay_few(song, call, monkeypatch):
    monkeypatch.setattr(proposals, "MAX_KNOWN", 3)
    for _ in range(6):
        put(song)
    assert len(call("GET")[1]["proposals"]) == 6 and len(proposals._known) == 3


def test_piled_up_marks_are_cut(song, call):
    put(song, title="Z" + "\u0301" * 100, reason="Việt e\u0323\u0302")
    found = call("GET")[1]["proposals"][0]
    assert (found["title"], found["reason"]) == ("Z" + "\u0301" * 4, "Việt e\u0323\u0302")


def test_a_changed_answer_stays_with_its_caller(song):
    put(song)
    proposals.create(PROJECT_ID, song, {"kind": "arrangement", "title": "Neu", "song_version": 1, "order": ["b", "a"], "sections": [
        {"id": "a", "tick_start": 0, "tick_end": 1920}, {"id": "b", "tick_start": 1920, "tick_end": 3840}]})
    before = json.dumps(proposals.listing(PROJECT_ID, song))
    for p in proposals.listing(PROJECT_ID, song)["proposals"]:
        p["origin"]["agent"] = p["title"] = "verändert"
        if p["kind"] == "arrangement":
            p["order"].reverse()
            p["sections"][0]["name"] = "verändert"
    assert json.dumps(proposals.listing(PROJECT_ID, song)) == before


def test_a_file_swapped_while_reading_is_not_mixed_up(song, monkeypatch):
    first, other = put(song, title="Erster"), put(song, title="Anderer")
    where, fstat = folder(song) / "proposals", os.fstat
    swapped, inode = [], (where / f"{first}.json").stat().st_ino

    def swap(fd):
        info = fstat(fd)
        if not swapped and info.st_ino == inode:
            swapped.append(os.replace(where / f"{other}.json", where / f"{first}.json"))
        return info
    proposals._known.clear()
    monkeypatch.setattr(proposals.os, "fstat", swap)
    proposals.listing(PROJECT_ID, song)
    monkeypatch.undo()
    assert swapped and [p["title"] for p in proposals.listing(PROJECT_ID, song)["proposals"]] == ["Anderer"]
    # Was unter der alten Datei gemerkt ist, stammt auch aus ihr.
    assert [json.loads(text)["title"] for key, text in proposals._known.items() if key[2] == inode] == ["Erster"]
