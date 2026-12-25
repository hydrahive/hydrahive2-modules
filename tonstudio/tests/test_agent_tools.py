"""R1: Lese-Werkzeuge für Agenten – Inhalt, Weiterlesen, Grenzen, und dass nichts verändert wird."""
from __future__ import annotations

import asyncio
import json
import re
import time
from pathlib import Path

import pytest

from backend import lyrics, songs, storage
from backend.agent_tools import TOOLS
from backend.agent_tools.foreign import MAX_CHARS
from backend.agent_tools.names import DRUMS, GM_NAMES
from conftest import PROJECT_ID

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
BAR = 1920


@pytest.fixture(autouse=True)
def _admin(monkeypatch):
    """Rechte prüft test_agent_tools_access.py, hier ist der Nutzer freigeschaltet."""
    from hydrahive.access import check
    monkeypatch.setattr(check, "can_use_as", lambda user, capability: True)


def run(name: str, args: dict | None = None, project_id: str | None = PROJECT_ID, user: str = "testuser"):
    from hydrahive.tools.base import ToolContext
    ctx = ToolContext(session_id="s", agent_id="a", user_id=user, workspace=Path("/tmp"), project_id=project_id)
    return asyncio.run(next(t for t in TOOLS if t.name == name).execute(args or {}, ctx))


def text(name: str, args: dict | None = None) -> str:
    result = run(name, args)
    assert result.success, result.error
    assert len(result.output) <= MAX_CHARS
    return result.output


def data(answer: str) -> list[str]:
    lines = answer.split("\n")
    start = next(i for i, x in enumerate(lines) if x.startswith("<<<TONSTUDIO-DATEN"))
    assert lines[-1].startswith("<<<ENDE TONSTUDIO-DATEN")
    return lines[start + 1:-1]


def part(id_: str, pattern: str, start: int, length: int, **more) -> dict:
    return {"id": id_, "pattern_id": pattern, "tick_start": start, "length": length, "offset": 0, "mute": False, **more}


def demo(**more) -> dict:
    return songs.create(PROJECT_ID, {
        "title": "Nachtfahrt", "key": "A minor", "tempo_map": [{"tick": 0, "bpm": 120}, {"tick": 2 * BAR, "bpm": 90}],
        "signature_map": [{"tick": 0, "num": 4, "den": 4}, {"tick": 2 * BAR, "num": 3, "den": 4}], "chords": [{"tick": 0, "name": "Am7"}],
        "sections": [{"id": "s1", "name": "Strophe", "kind": "verse", "tick_start": 0, "tick_end": 2 * BAR}],
        "patterns": {"p1": {"name": "Linie", "length": BAR, "notes": [[0, 480, 45, 90], [960, 240, 48, 70, {"p": 0.5}]]},
                     "p2": {"name": "Beat", "kind": "drums", "length": 960, "notes": [[0, 60, 36, 100], [480, 60, 42, 80]]}},
        "tracks": [{"id": "t1", "kind": "midi", "name": "Bass", "role": "bass", "transpose": -12, "instrument": {"program": 33},
                    "parts": [part("b1", "p1", 0, 2 * BAR), part("b2", "p1", 2 * BAR, 1440, mute=True)]},
                   {"id": "t2", "kind": "midi", "name": "Drums", "role": "drums", "mute": True, "gain_db": -6, "instrument": {"drums": True},
                    "parts": [part("b3", "p2", 0, BAR)]}],
        "score": {"ref": None, "file_name": "alt.mid", "copyright": "© Wer", "texts": [[0, "lyric", "la"]]}, **more})


def test_songs_lists_what_matters():
    song = demo()
    line = next(x for x in data(text("tonstudio_songs")) if song["id"] in x)
    assert line == (f'Song {song["id"]}: "Nachtfahrt", 120 BPM (1 Tempowechsel), 4/4 (1 Taktwechsel), Tonart "A minor", '
                    "3 Takte (0:06), 2 Spuren")


def test_song_shows_the_structure():
    song = demo()
    lyrics.save(PROJECT_ID, song["id"], {"text": "Zeile eins\nZeile zwei", "expected_version": 0})
    answer = text("tonstudio_song", {"song_id": song["id"]})
    for wanted in ('Spur t1 "Bass": MIDI, Klang Electric Bass (finger) (Programm 34), Rolle bass, 0 dB, 2 Blöcke, transponiert -12 Halbtöne',
                   'Spur t2 "Drums": MIDI, Schlagzeug, Klang eingebaut (Programm 1), Rolle drums, -6 dB, 1 Blöcke, STUMM',
                   'Abschnitt s1 "Strophe" (verse): 1.1.0 bis 3.1.0', 'Akkord 1.1.0 "Am7"', "Tempo ab 3.1.0: 90 BPM", "Takt ab 3.1.0: 3/4",
                   "Block b1 auf t1: 1.1.0 bis 3.1.0, Pattern p1, 2-mal so lang wie das Pattern", "0.75-mal so lang wie das Pattern, STUMM",
                   'Pattern p2 "Beat": Schlagzeug, 960 Ticks lang, 2 Noten', 'Urheberhinweis "© Wer"', 'Text 1.1.0 ("lyric"): "la"',
                   'Liedtext 2: "Zeile zwei"'):
        assert wanted in answer
    assert data(text("tonstudio_song", {"song_id": song["id"], "what": "chords"})) == ['Akkord 1.1.0 "Am7"']


def test_notes_sound_like_the_song():
    song = demo()
    answer = text("tonstudio_notes", {"song_id": song["id"], "track_id": "t1"})
    assert data(answer) == ["1.1.0 A1 33 480 90", "1.3.0 C2 36 240 70 [Chance 50 %]", "2.1.0 A1 33 480 90", "2.3.0 C2 36 240 70 [Chance 50 %]"]
    assert "1 stumme Blöcke" in answer and "(der Song hat 3): 4 Noten" in answer
    drums = text("tonstudio_notes", {"song_id": song["id"], "track_id": "t2", "from_bar": 1, "to_bar": 1})
    assert data(drums) == ["1.1.0 Bassdrum 36 60 100", "1.2.0 Hi-Hat geschlossen 42 60 80", "1.3.0 Bassdrum 36 60 100", "1.4.0 Hi-Hat geschlossen 42 60 80"]
    assert "Die Spur selbst ist stumm geschaltet." in drums


def test_solo_and_groups_silence_a_track():
    def heard(own: dict, other: dict, group: dict) -> str:
        song = demo(groups=[{"id": "g", "name": "G", **group}], tracks=[{"id": "t1", "kind": "midi", "group": "g", **own}, {"id": "t2", "kind": "midi", **other}])
        return text("tonstudio_notes", {"song_id": song["id"], "track_id": "t1"})
    assert "weil andere Spuren auf Solo stehen" in heard({}, {"solo": True}, {})
    assert "Die Gruppe der Spur ist stumm geschaltet." in heard({"solo": True}, {}, {"mute": True})
    for own, other, group in (({"solo": True}, {"solo": True}, {}), ({}, {"solo": True}, {"solo": True}), ({}, {"mute": True}, {})):
        assert "Solo" not in (answer := heard(own, other, group)) and "stumm" not in answer


def test_reading_on_gives_everything_once():
    notes = [[i * 7, 5, 40 + i % 40, 90] for i in range(1000)]
    song = demo(patterns={"p1": {"length": 7000, "notes": notes}, "p2": {"length": 960, "notes": []}})
    args, seen = {"song_id": song["id"], "track_id": "t1", "from_bar": 1, "to_bar": 2}, []
    for _ in range(20):
        answer = text("tonstudio_notes", args)
        seen += data(answer)
        follow = re.search(r"NICHT VOLLSTÄNDIG, weiterlesen: tonstudio_notes\(.*offset=(\d+)\)", answer)
        if not follow:
            break
        args["offset"] = int(follow[1])
    assert len(seen) == len([n for n in notes if n[0] < 2 * BAR]) == len(set(seen))
    assert "Keine Zeilen ab 9999" in text("tonstudio_notes", {**args, "offset": 9999})


def test_many_songs_come_in_pages():
    ids = {demo(title=f"Song {i}")["id"] for i in range(23)}
    first = text("tonstudio_songs")
    assert "Weiter mit tonstudio_songs(offset=20)" in first
    both = data(first) + data(text("tonstudio_songs", {"offset": 20}))
    assert ids <= {x.split()[1].rstrip(":") for x in both}


@pytest.mark.parametrize("args, message", [
    ({"from_bar": 0}, "from_bar muss"), ({"from_bar": 5, "to_bar": 4}, "to_bar muss"), ({"from_bar": 1, "to_bar": 65}, "to_bar muss"), ({"from_bar": True}, "from_bar muss"),
    ({"offset": -1}, "offset muss"), ({"offset": "1"}, "offset muss"), ({"track_id": "weg"}, "Spur gibt es"), ({"track_id": ["t1"]}, "Spur gibt es"), ({"song_id": "f" * 32}, "gibt es in diesem Projekt nicht"),
    ({"song_id": "../../etc"}, "gibt es in diesem Projekt nicht"), ({"song_id": None}, "gibt es in diesem Projekt nicht"), ({"song_id": {"a": 1}}, "gibt es in diesem Projekt nicht")])
def test_wrong_arguments_get_a_clear_answer(args, message):
    result = run("tonstudio_notes", {"song_id": demo()["id"], "track_id": "t1", **args})
    assert not result.success and message in result.error


def test_wrong_part_and_audio_track():
    song = demo(tracks=[{"id": "a1", "kind": "audio", "name": "Take", "clips": []}])
    assert "what muss" in run("tonstudio_song", {"song_id": song["id"], "what": "secrets"}).error
    assert "Audio-Spur" in run("tonstudio_notes", {"song_id": song["id"], "track_id": "a1"}).error


@pytest.mark.parametrize("content", [b"", b"{", b"[]", b"\xff\xfe", b'{"format": "x"}',
                                     b'{"format": "hydrahive.song", "format_version": 2, "id": "GEHEIM", "updated_at": 5, "tracks": [5]}',
                                     b'{"format": "hydrahive.song", "format_version": 2, "title": "GEHEIM", "tracks": 5}', b"[" * 100_000])
def test_broken_file_is_reported_without_its_content(content):
    song = demo()
    (storage.songs_dir(PROJECT_ID) / song["id"] / "song.json").write_bytes(content)
    for name, args in (("tonstudio_song", {}), ("tonstudio_notes", {"track_id": "t1"})):
        result = run(name, {"song_id": song["id"], **args})
        assert not result.success and "GEHEIM" not in result.error and ("beschädigt" in result.error or "gibt es" in result.error)
    assert run("tonstudio_songs").success


def test_hundred_thousand_notes(capsys):
    notes = [[i // 4 * 10, 9, 30 + i % 60, 90] for i in range(100_000)]
    song = demo(patterns={"p1": {"length": 250_000, "notes": notes}, "p2": {"length": 960, "notes": []}},
                tracks=[{"id": "t1", "kind": "midi", "parts": [part("b1", "p1", 0, 250_000)]}])
    for name, args in (("tonstudio_songs", {}), ("tonstudio_song", {"song_id": song["id"]}),
                       ("tonstudio_notes", {"song_id": song["id"], "track_id": "t1", "from_bar": 60, "to_bar": 123})):
        start = time.monotonic()
        answer = text(name, args)
        seconds = time.monotonic() - start
        with capsys.disabled():
            print(f"\n  100.000 Noten, {name}: {seconds:.2f} s, {len(answer)} Zeichen", end="")
        assert seconds < 5


@pytest.mark.parametrize("tempo", [
    [{"tick": 0, "bpm": 1e-310}], [{"tick": 0, "bpm": 400, "ramp": True}, {"tick": BAR, "bpm": 5e-324}],
    [{"tick": 0, "bpm": 5e-324, "ramp": True}, {"tick": BAR, "bpm": 400}]])
def test_absurd_tempo_does_not_hide_the_other_songs(tempo):
    """Der Server nimmt jedes Tempo über 0 an, auch eines, mit dem sich nicht mehr rechnen lässt."""
    good, odd = demo()["id"], demo(title="Schnecke", tempo_map=tempo)["id"]
    listed = text("tonstudio_songs")
    assert good in listed and odd in listed and "Nachtfahrt" in listed and "Schnecke" in listed
    assert "Schnecke" in text("tonstudio_song", {"song_id": odd})
    assert data(text("tonstudio_notes", {"song_id": odd, "track_id": "t1"}))


def test_a_song_that_cannot_be_described_stays_a_single_line(monkeypatch):
    from backend.agent_tools import read
    good, odd = demo()["id"], demo(title="Rechenfehler")["id"]
    real = read.summary
    monkeypatch.setattr(read, "summary", lambda song: 1 // 0 if song["id"] == odd else real(song))
    listed = text("tonstudio_songs")
    assert good in listed and "Nachtfahrt" in listed and f"Song {odd}: Datei beschädigt" in listed


def test_nothing_changes_on_disk():
    song = demo()
    lyrics.save(PROJECT_ID, song["id"], {"text": "alt", "expected_version": 0})
    folder = storage.songs_dir(PROJECT_ID) / song["id"]
    (folder / "lyrics.md").write_text("von außen geändert")
    def state():
        return {p.relative_to(folder): (p.stat().st_mtime_ns, p.read_bytes() if p.is_file() else b"") for p in folder.rglob("*")}
    before = state()
    text("tonstudio_songs")
    assert "von außen geändert" in text("tonstudio_song", {"song_id": song["id"]})
    text("tonstudio_notes", {"song_id": song["id"], "track_id": "t1"})
    assert state() == before


def test_names_match_the_frontend():
    gm = re.search(r"GM_NAMES = `(.*?)`", (FRONTEND / "midi/gm.ts").read_text(), re.S)[1].replace("\n", "|").split("|")
    drums = re.search(r"const DRUMS = `(.*?)`", (FRONTEND / "studio/beat/drumNames.ts").read_text(), re.S)[1].split("\n")
    assert (GM_NAMES, DRUMS) == (gm, [x.split("|")[0] for x in drums])


def test_tools_are_registered_and_take_no_project():
    import backend
    class Ctx:
        tools: list = []
        def register_router(self, router): pass
        def register_tool(self, tool): self.tools.append(tool)
    backend.register(Ctx())
    assert [t.name for t in Ctx.tools] == ["tonstudio_songs", "tonstudio_song", "tonstudio_notes", "tonstudio_propose_notes", "tonstudio_propose_arrangement", "tonstudio_propose_lyrics", "tonstudio_propose_mix", "tonstudio_preview"]
    assert all("project" not in json.dumps(t.schema) for t in Ctx.tools)
