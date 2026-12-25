"""R4: tonstudio_preview rechnet mit dem echten Render-Programm. Gemessen wird am fertigen MP3."""
from __future__ import annotations

import array
import asyncio
import json
import math
import re
import shutil
import struct
import subprocess
import wave
from pathlib import Path

import pytest

from backend import preview, proposals, render_run, songs, storage
from _hh_isolation import remove_test_tree
from backend.render_run import RenderFailed
from conftest import OTHER_PROJECT_ID, PROJECT_ID
from test_agent_tools import _admin, part, run, text  # noqa: F401 - _admin schaltet den Nutzer frei

pytestmark = [pytest.mark.usefixtures("client"),
              pytest.mark.skipif(not all(map(shutil.which, ("node", "ffmpeg", "ffprobe"))), reason="node oder ffmpeg fehlt")]
TOOL, BAR = "tonstudio_preview", 1920


def tone(rel: str = "generated/ton.wav", seconds: float = 2, level: float = 0.5) -> str:
    path = storage.workspace_root(PROJECT_ID) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(b"".join(struct.pack("<h", int(32767 * level * math.sin(2 * math.pi * 440 * i / 44100))) for i in range(int(44100 * seconds))))
    return rel


def clip(rel: str, start: float = 0, length: float = 2) -> dict:
    return {"id": f"c{start}", "source_rel": rel, "t_start": start, "src_start": 0, "src_end": length}


def song(*tracks, **more) -> str:
    """Zwei Takte Bass, 120 BPM: ein Takt sind 2 s."""
    return songs.create(PROJECT_ID, {
        "title": "Geheim", "patterns": {"p": {"name": "x", "length": BAR, "notes": [[0, 1800, 45, 110]]}},
        "tracks": list(tracks) or [{"id": "t1", "kind": "midi", "name": "Bass", "instrument": {"program": 33}, "parts": [part("b", "p", 0, 2 * BAR)]}], **more})["id"]


def audio(*clips, **more) -> dict:
    return {"id": "a1", "kind": "audio", "name": "Ton", "clips": list(clips), **more}


def listen(sid: str, **args) -> tuple[Path, str]:
    result = run(TOOL, {"song_id": sid, **args})
    assert result.success, result.error
    return Path(result.output["output_file"]), result.output["info"]


def refused(message: str, sid: str, **args) -> None:
    result = run(TOOL, {"song_id": sid, **args})
    assert not result.success and message in result.error, result.error


def level(path: Path, start: float, seconds: float) -> float:
    """Effektivwert der linken Seite. Mit ``-ac 1`` zählte ffmpeg beide Seiten zusammen."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(start), "-t", str(seconds), "-i", str(path), "-ac", "2", "-f", "f32le", "-"], capture_output=True, check=True).stdout
    values = array.array("f", raw)[0::2]
    return math.sqrt(sum(v * v for v in values) / len(values))


def length(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], capture_output=True, check=True)
    return float(out.stdout)


def shelf() -> Path:
    return storage.workspace_root(PROJECT_ID) / "tonstudio" / "previews"


def test_whole_song_becomes_a_player_and_the_song_stays():
    from hydrahive.runner._media import extract_media
    sid = song()
    file = storage.songs_dir(PROJECT_ID) / sid / "song.json"
    before = file.read_bytes()
    result = run(TOOL, {"song_id": sid})
    path = Path(result.output["output_file"])
    assert path.parent == shelf() and path.is_file() and length(path) >= 4 and level(path, 0.1, 1) > 0.01
    assert extract_media(result, None) == [{"kind": "audio", "path": str(path)}]
    assert "der ganze Song" in result.output["info"] and "Geheim" not in json.dumps(result.output) and file.read_bytes() == before
    assert not [p for p in shelf().iterdir() if p.suffix != ".mp3"]


def test_bars_audio_and_level():
    rel = tone()
    sid = song(audio(clip(rel, 2), clip(rel, 4)))
    path, info = listen(sid, from_bar=2, to_bar=2)
    assert "Takt 2," in info and abs(length(path) - 2) < 0.1
    # Sinus mit 0,5 Spitze in der Mitte: 0,354 Effektivwert je Seite, durch das Panorama −3 dB
    assert level(path, 0.5, 1) == pytest.approx(0.25, abs=0.02)
    silent, info = listen(sid, from_bar=1, to_bar=1)
    assert "nichts zu hören" in info and level(silent, 0.2, 1) < 1e-3
    _, info = listen(sid, from_bar=3, to_bar=99)
    assert "Takt 3," in info
    refused("er hat 3 Takte", sid, from_bar=4)
    refused("to_bar muss", sid, from_bar=3, to_bar=2)


def test_too_loud_is_lowered():
    sid = song(audio(clip(tone(level=0.99)), gain_db=6), master={"gain_db": 6})
    path, info = listen(sid, from_bar=1, to_bar=1)
    assert "übersteuert" in info and level(path, 0.5, 1) == pytest.approx(0.891 / math.sqrt(2), abs=0.03)


def test_mix_proposal_is_heard_but_not_applied():
    sid = song(audio(clip(tone()), mute=True))
    text("tonstudio_propose_mix", {"song_id": sid, "title": "An", "reason": "Test", "changes": [{"track_id": "a1", "mute": False}]})
    pid = proposals.listing(PROJECT_ID, sid)["proposals"][0]["id"]
    assert "nichts zu hören" in listen(sid, from_bar=1, to_bar=1)[1]
    path, info = listen(sid, from_bar=1, to_bar=1, proposal_id=pid)
    assert pid in info and "nicht übernommen" in info and level(path, 0.5, 1) > 0.2
    assert songs.get(PROJECT_ID, sid)["tracks"][0]["mute"] is True
    proposals.change(PROJECT_ID, sid, pid, "accepted")
    refused("schon übernommen", sid, proposal_id=pid)


def test_notes_proposal_may_start_behind_the_song():
    sid = song()
    text("tonstudio_propose_notes", {"song_id": sid, "kind": "melody", "title": "M", "reason": "Test", "new_track": {"name": "Neu", "program": 1},
                                     "from_bar": 4, "bars": 1, "notes": "4.1.0 C4 960 100"})
    pid = proposals.listing(PROJECT_ID, sid)["proposals"][0]["id"]
    path, info = listen(sid, from_bar=4, proposal_id=pid)
    assert "Takt 4," in info and level(path, 0.1, 0.5) > 0.005
    refused("er hat 2 Takte", sid, from_bar=4)


@pytest.mark.parametrize("quiet", [{"mute": True}, {"group": "g"}, {}])
def test_proposed_notes_wake_their_silent_track(quiet):
    """Stumme Spur, stumme Gruppe, Solo auf einer anderen. Das eigene Sample der Spur muss dann auch dabei sein."""
    pad = {"source_rel": tone("generated/pad.wav", 0.5), "start_s": 0, "end_s": None, "tune": 0, "gain_db": 0, "pan": 0, "choke": 0}
    drums = {"id": "t1", "kind": "midi", "name": "Beat", "instrument": {"drums": True}, "pads": {"36": pad}, "parts": [], **quiet}
    other = {"id": "t2", "kind": "midi", "name": "Bass", "solo": not quiet, "mute": False, "parts": [part("b", "p", 0, BAR)], "gain_db": -60}
    sid = song(drums, other, groups=[{"id": "g", "name": "G", "mute": True}])
    text("tonstudio_propose_notes", {"song_id": sid, "kind": "beat", "title": "B", "reason": "Test", "track_id": "t1", "from_bar": 1, "bars": 1, "notes": "1.1.0 36 960 127"})
    pid = proposals.listing(PROJECT_ID, sid)["proposals"][0]["id"]
    assert level(listen(sid, from_bar=1, to_bar=1)[0], 0.05, 0.3) < 0.005
    path, info = listen(sid, from_bar=1, to_bar=1, proposal_id=pid)
    assert level(path, 0.05, 0.3) > 0.05 and "gerade stumm" in info


def test_reason_when_the_track_was_transposed():
    sid = song()
    text("tonstudio_propose_notes", {"song_id": sid, "kind": "bass", "title": "B", "reason": "Test", "track_id": "t1", "from_bar": 1, "bars": 1, "notes": "1.1.0 C7 960 100"})
    pid, now = proposals.listing(PROJECT_ID, sid)["proposals"][0]["id"], songs.get(PROJECT_ID, sid)
    songs.save(PROJECT_ID, sid, {**now, "tracks": [{**now["tracks"][0], "transpose": -60}]}, expected_version=now["version"])
    refused("anders transponiert", sid, proposal_id=pid)


def test_bars_reach_to_the_end_of_a_fade():
    points = [{"tick": 0, "value": 0}, {"tick": 4 * BAR, "value": -12}, {"tick": 9 * BAR, "value": -12}]
    sid = song(master={"automation": [{"param": "gain_db", "on": True, "points": points}]})
    path, info = listen(sid, from_bar=1)
    assert "Takte 1 bis 4," in info and abs(length(path) - 8) < 0.1
    refused("er hat 4 Takte", sid, from_bar=5)


def test_arrangement_counts_the_new_bars():
    sections = [{"id": f"s{i}", "name": f"S{i}", "tick_start": i * BAR, "tick_end": (i + 1) * BAR} for i in range(2)]
    sid = song(audio(clip(tone(), 2)), sections=sections)
    text("tonstudio_propose_arrangement", {"song_id": sid, "title": "A", "reason": "Test", "order": ["s1", "s0", "s1"]})
    pid = proposals.listing(PROJECT_ID, sid)["proposals"][0]["id"]
    assert level(listen(sid, from_bar=1, to_bar=1, proposal_id=pid)[0], 0.5, 1) > 0.2
    assert "Takt 3," in listen(sid, from_bar=3, proposal_id=pid)[1]
    refused("er hat 3 Takte", sid, from_bar=4, proposal_id=pid)
    now = songs.get(PROJECT_ID, sid)
    songs.save(PROJECT_ID, sid, {**now, "sections": sections[:1]}, expected_version=now["version"])
    refused("Abschnitte des Songs stehen inzwischen anders", sid, proposal_id=pid)


def test_missing_files_are_named_by_number_only():
    sid = song(audio(), audio(clip("generated/Geheimnis.wav"), id="a2"))
    refused("Spur Nummer 2 von oben", sid)
    assert "Geheimnis" not in run(TOOL, {"song_id": sid}).error
    refused("nichts, was klingen", song(audio()))
    refused("höchstens 10 Minuten", song(tracks=[{"id": "t1", "kind": "midi", "parts": [part("b", "p", 0, 400 * BAR)]}]))


def test_playlists_and_links_open_nothing(tmp_path):
    outside = tmp_path / "fremd.wav"
    shutil.copy(storage.workspace_root(PROJECT_ID) / tone(), outside)
    folder = storage.workspace_root(PROJECT_ID) / "generated"
    (folder / "liste.mp3").write_text(f"#EXTM3U\n#EXTINF:2,\n{outside}\n")
    (folder / "concat.wav").write_text(f"ffconcat version 1.0\nfile '{outside}'\n")
    (folder / "link.wav").unlink(missing_ok=True)
    (folder / "link.wav").symlink_to(outside)
    for name in ("liste.mp3", "concat.wav", "link.wav"):
        refused("Eine Audiodatei des Songs fehlt", song(audio(clip(f"generated/{name}"))))


def test_too_many_files_and_too_long_altogether(monkeypatch):
    sid = song(audio(clip(tone()), clip(tone("generated/zwei.wav"), 4)))
    monkeypatch.setattr(preview, "MAX_SOUNDS", 1)
    refused("zusammen zu groß", sid)
    listen(sid, from_bar=1, to_bar=1)          # Nach einem Fehler ist der Platz wieder frei, und die zweite Datei klingt hier nicht.
    monkeypatch.setattr(preview, "TIMEOUT_S", 0.01)
    refused("zu lange gedauert", sid, from_bar=1, to_bar=1)


def test_with_a_microphone_recording_the_preview_stays_one():
    from backend import library, produce, recordings
    root, name = storage.workspace_root(PROJECT_ID), f"{storage.new_id()}.flac"
    with recordings.shelf(PROJECT_ID, make=True):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(root / tone()), str(root / "tonstudio/recordings" / name)], check=True)
    sid = song(audio(clip(f"tonstudio/recordings/{name}")))
    path, info = listen(sid, from_bar=1, to_bar=1)
    rel = storage.rel_to_workspace(PROJECT_ID, path)
    assert "Mikrofon" in info and level(path, 0.5, 1) > 0.2 and rel.startswith("tonstudio/recordings/previews/") and storage.is_recording(rel)
    library.write_sidecar(path, {"origin": "template"})
    assert produce.template_path(PROJECT_ID, rel) is None
    assert [r["source_rel"] for r in recordings.listing(PROJECT_ID)] == [f"tonstudio/recordings/{name}"]          # erscheint nicht in der Bibliothek
    recordings.remove(PROJECT_ID, f"tonstudio/recordings/{name}")
    remove_test_tree(path.parent)          # Andere Tests zählen den Ordner der Aufnahmen genau ab.


def test_unknown_proposals():
    sid = song()
    for wrong in ("0" * 32, "../../x", 7):
        refused("gibt es zu dem Song nicht", sid, proposal_id=wrong)
    text("tonstudio_propose_lyrics", {"song_id": sid, "title": "T", "reason": "Test", "text": "[Verse]\nla"})
    refused("Liedtext lässt sich nicht anhören", sid, proposal_id=proposals.listing(PROJECT_ID, sid)["proposals"][0]["id"])


def test_only_the_newest_stay_and_a_linked_folder_is_refused(monkeypatch, tmp_path):
    monkeypatch.setattr(preview, "KEEP", 2)
    sid = song()
    made = [listen(sid, from_bar=1, to_bar=1)[0] for _ in range(3)]
    assert sorted(shelf().iterdir()) == sorted(made[1:])
    for p in made[1:]:
        p.unlink()
    shelf().rmdir()
    shelf().symlink_to(tmp_path)
    try:
        refused("ließ sich nicht rechnen", sid)
        assert list(tmp_path.iterdir()) == []
    finally:
        shelf().unlink()


@pytest.mark.parametrize(("name", "value", "message"), [
    ("TIMEOUT_S", 0.05, "zu lange gedauert"), ("MAX_MEMORY", 60 * 1024 ** 2, "ließ sich nicht rechnen"), ("PROGRAM", Path("/gibt/es/nicht"), "Node fehlt, oder")])
def test_limits_and_missing_program(monkeypatch, caplog, name, value, message):
    monkeypatch.setattr(render_run, name, value)
    refused(message, song())


def test_node_gets_no_secrets(monkeypatch, tmp_path):
    """Leere Umgebung, und was das Programm auf stderr schreibt, erreicht den Agenten nicht."""
    fake = tmp_path / "x.mjs"
    fake.write_text("process.stderr.write(`/geheim/pfad ${Object.keys(process.env).filter((k) => k.startsWith('HH_'))}`)\n"
                    "process.stdout.write(JSON.stringify({ ok: false, error: 'erfunden', at: '/geheim' }))\n")
    monkeypatch.setattr(render_run, "PROGRAM", fake)
    monkeypatch.setenv("HH_TEST_SECRET", "x")
    seen: list[str] = []
    monkeypatch.setattr(render_run.logger, "warning", lambda text, *args: seen.append(text % args))
    result = run(TOOL, {"song_id": song()})
    assert not result.success and "geheim" not in result.error and "erfunden" not in result.error
    assert "HH_" not in seen[0] and "/geheim/pfad" in seen[0]


def test_one_at_a_time_and_cancel_ends_node(monkeypatch, tmp_path):
    fake, note = tmp_path / "slow.mjs", tmp_path / "pid"
    fake.write_text(f"import {{ appendFileSync }} from 'node:fs'\nappendFileSync({json.dumps(str(note))}, process.pid + '\\n')\nsetInterval(() => {{}}, 1000)\n")
    monkeypatch.setattr(render_run, "PROGRAM", fake)
    content = songs.get(PROJECT_ID, song())

    async def go():
        jobs = [asyncio.create_task(preview.make(PROJECT_ID, content, user=f"u{i // 2}")) for i in range(1 + preview.MAX_WAITING)]
        while not note.exists():
            await asyncio.sleep(0.02)
        await asyncio.sleep(0.3)
        for user, own in (("u0", True), ("neu", False)):
            with pytest.raises(preview.Busy) as busy:
                await preview.make(PROJECT_ID, content, user=user)
            assert busy.value.own is own
        pids = note.read_text().split()
        for j in jobs:
            j.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        return pids
    pids = asyncio.run(go())
    assert len(pids) == 1 and not Path(f"/proc/{pids[0]}").exists() and preview._waiting == 0 and not preview._users and not preview._one.locked()


def test_foreign_project_gets_nothing():
    other = songs.create(OTHER_PROJECT_ID, {"title": "x"})["id"]
    refused("gibt es in diesem Projekt nicht", other)


def test_every_code_of_the_program_has_a_message():
    source = (Path(__file__).resolve().parents[1] / "frontend/render/renderError.ts").read_text()
    codes = set(re.findall(r'\| "(\w+)"', source))
    from backend.agent_tools.preview import _ERRORS, _message
    assert codes - set(_ERRORS) == {"job_invalid", "job_too_large", "stretch_failed", "worklet_failed", "output_failed", "render_failed"}
    reasons = set(re.findall(r"^  (proposal_\w+):", (Path(__file__).resolve().parents[1] / "frontend/edit/errors.ts").read_text(), re.M))
    from backend.agent_tools.preview import _STALE
    assert reasons == set(_STALE) and "Spur gibt es nicht mehr" in _message(RenderFailed("proposal_stale", "proposal_track"))
    assert all("{" not in _message(RenderFailed(c, "song.tracks[0]")) for c in codes)


def test_one_user_cannot_block_the_others(monkeypatch):
    """Wer zwei bestellt hat, wartet. Ein anderer kommt gleich nach der laufenden und der einen davor dran."""
    order: list[str] = []

    async def fake(project_id, song, proposal, span):
        order.append(song)
        await asyncio.sleep(0.02)
    monkeypatch.setattr(preview, "_limited", fake)
    monkeypatch.setattr(preview, "_one", asyncio.Semaphore(1))          # Die andere hängt an der Schleife des vorigen Tests.

    async def go():
        async def ask(user, name):
            try:
                await preview.make(PROJECT_ID, name, user=user)
            except preview.Busy:
                order.append(f"{name} abgelehnt")
        await asyncio.gather(*(ask("a", f"a{i}") for i in range(4)), ask("b", "b0"))
    asyncio.run(go())
    assert order == ["a0", "a2 abgelehnt", "a3 abgelehnt", "a1", "b0"] and not preview._users
