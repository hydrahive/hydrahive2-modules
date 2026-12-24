"""Speichern über einen Zwischennamen: Wer dort eine Verknüpfung hinlegt, darf keine fremde Datei überschreiben lassen."""
# ruff: noqa: F811 - Fixtures kommen aus _links.py
from __future__ import annotations

import os

import pytest
from _links import aufraeumen, fremd, vor_dem_oeffnen  # noqa: F401 - Fixtures

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"


def test_song_speichern_folgt_keiner_verknuepfung(client, auth_headers, ws, fremd):
    song = client.post(f"{P}/songs", json={"title": "Lied"}, headers=auth_headers).json()["id"]
    ordner = ws / "tonstudio" / "songs" / song
    (ordner / "song.tmp").symlink_to(fremd)
    (ordner / "versions").mkdir(exist_ok=True)
    for n in range(1, 4):
        (ordner / "versions" / f"{n}.tmp").symlink_to(fremd)
    stand = client.get(f"{P}/songs/{song}", headers=auth_headers).json()
    r = client.put(f"{P}/songs/{song}", json={**stand, "title": "Neu", "expected_version": stand["version"]}, headers=auth_headers)
    assert r.status_code == 200, r.text
    assert not (ordner / "song.json").is_symlink() and '"Neu"' in (ordner / "song.json").read_text("utf-8")


@pytest.mark.parametrize("was", ["write_json", "sidecar", "labels", "cache"])
def test_begleitdateien_folgen_keiner_verknuepfung(ws, tmp_path, fremd, was):
    from backend import _meta, library, sources, storage
    wurzel = storage.tonstudio_root(PROJECT_ID)
    clip = storage.clips_dir(PROJECT_ID) / f"{storage.new_id()}.wav"
    clip.write_bytes(b"x")
    ziel, tmp, tat = {
        "write_json": (tmp_path / "a.json", tmp_path / "a.tmp", lambda: storage.write_json(tmp_path / "a.json", {"a": "ä"})),
        "sidecar": (clip.with_suffix(".json"), clip.with_suffix(".json.tmp"), lambda: library.write_sidecar(clip, {"name": "x"})),
        "labels": (f := wurzel / sources._LABELS, f.with_suffix(".tmp"), lambda: sources.set_label(PROJECT_ID, storage.rel_to_workspace(PROJECT_ID, clip), "x")),
        "cache": (f := wurzel / _meta._CACHE, f.with_suffix(".tmp"), lambda: _meta._save(PROJECT_ID, {"a": 1})),
    }[was]
    tmp.symlink_to(fremd)
    try:
        tat()
        normal = tmp_path / "normal"
        normal.write_text("x")
        assert ziel.is_file() and not ziel.is_symlink() and ziel.stat().st_mode == normal.stat().st_mode, "Rechte wie bisher"
    finally:
        tmp.unlink(missing_ok=True)
        clip.unlink()


def test_auch_ein_erratener_name_wird_nicht_beschrieben(tmp_path, fremd, vor_dem_oeffnen):
    from backend import storage
    vor_dem_oeffnen(".tmp", lambda name: (tmp_path / os.path.basename(name)).symlink_to(fremd), schreibend=True)
    with pytest.raises(FileExistsError):
        storage.write_json(tmp_path / "a.json", {"a": 1})
