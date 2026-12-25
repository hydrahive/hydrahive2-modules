"""R2, Liedtext: Format und Ablage. Die Liste bleibt klein, den Text selbst liefert nur die Einzelansicht."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend import proposals, songs, storage
from backend.lyric_marks import marks
from backend.lyrics import MAX_LYRICS
from conftest import MOD_PREFIX, PROJECT_ID

pytestmark = pytest.mark.usefixtures("client")
BASE = f"{MOD_PREFIX}/projects/{PROJECT_ID}/songs"


def body(**more) -> dict:
    return {"kind": "lyrics", "title": "Neuer Refrain", "reason": "Reimt sich", "text": "[Chorus]\nNeu\n", "before": "[Chorus]\nAlt", "song_version": 1, **more}


@pytest.fixture
def song() -> str:
    return songs.create(PROJECT_ID, {"title": "Probe"})["id"]


def put(song: str, **more) -> dict:
    return proposals.create(PROJECT_ID, song, body(**more))[0]


def test_the_list_has_line_counts_and_the_single_view_the_text(song, client, auth_headers):
    made, url = put(song), f"{BASE}/{song}/proposals"
    assert (made["text"], made["before"]) == ("[Chorus]\nNeu\n", "[Chorus]\nAlt")
    brief = client.get(url, headers=auth_headers).json()["proposals"][0]
    assert not {"text", "before", "notes", "pattern"} & set(brief) and (brief["kind"], brief["lines"], brief["lines_before"]) == ("lyrics", 3, 2)
    assert client.get(f"{url}/{made['id']}", headers=auth_headers).json() == made
    for path, state in (("accept", "accepted"), ("restore", "open"), ("discard", "discarded")):
        answer = client.post(f"{url}/{made['id']}/{path}", headers=auth_headers).json()
        assert (answer["state"], answer["changed"]) == (state, True) and not {"text", "before"} & set(answer)
    assert client.get(f"{url}/{made['id']}", headers=auth_headers).json()["text"] == made["text"]
    assert proposals.summary(put(song, before=""))["lines_before"] == 0


def test_cleaned_like_the_stored_lyrics_and_without_turning_marks(song):
    family, persian = "👩\u200d👩\u200d👧", "می\u200cخواهم"
    made = put(song, text=f"\r\nEins\rZwei\x00\t\u202eDrei\u2066\u200f\u061c\n{family} {persian}\n\n", before="\u200eAlt\r\n")
    assert (made["text"], made["before"]) == (f"\nEins\nZwei\tDrei\n{family} {persian}\n\n", "Alt\n")


@pytest.mark.parametrize("wrong", [
    {"text": ""}, {"text": " \n\t\n"}, {"text": "\u200b\u202e\ufeff"}, {"text": "[Chorus]\r\nAlt"}, {"text": "[Chorus]\n\u202eAlt"}, {"text": None}, {"text": ["x"]},
    {"text": "x" * (MAX_LYRICS + 1)}, {"before": "x" * (MAX_LYRICS + 1)}, {"before": None}, {"kind": "text"}, {"title": ""}],
    ids=["empty", "blank", "invisible", "same", "same but turned", "none", "list", "long", "long before", "no before", "kind", "title"])
def test_what_does_not_fit_is_not_stored(song, wrong):
    with pytest.raises(ValueError):
        put(song, **wrong)
    assert proposals.listing(PROJECT_ID, song)["proposals"] == []


@pytest.mark.parametrize("sign", ["🎵", '"', "\n"], ids=["emoji", "quote", "newline"])
def test_two_texts_of_full_length_fit_into_the_file(song, sign):
    text, before = sign * (MAX_LYRICS - 1) + "a", sign * (MAX_LYRICS - 1) + "b"
    made = put(song, text=text, before=before, title="🎵" * 120, reason="🎵" * 1000)
    size = (storage.songs_dir(PROJECT_ID) / song / "proposals" / f"{made['id']}.json").stat().st_size
    assert size < proposals.MAX_BYTES and proposals.get(PROJECT_ID, song, made["id"]) == made
    listed = proposals.listing(PROJECT_ID, song)
    assert listed["unreadable"] == 0 and len(json.dumps(listed, ensure_ascii=False)) < 3000


def test_marks_are_found_like_in_the_studio():
    cases = json.loads((Path(__file__).parent / "lyric_marks.json").read_text("utf-8"))
    assert len(cases) > 5
    for case in cases:
        assert list(marks(case["text"]).items()) == list(case["marks"].items())
