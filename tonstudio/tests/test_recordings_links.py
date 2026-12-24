"""K2, Server: Untergeschobene Verknüpfungen bei Aufnahmen. Die „fremde“ Datei darf sich nie ändern und nie herauskommen."""
# ruff: noqa: F811 - Fixtures kommen aus _links.py
from __future__ import annotations

import pytest
from _links import aufraeumen, fremd, verknuepfen, vor_dem_oeffnen  # noqa: F401 - Fixtures
from test_exports import P, code, kleine_stuecke, teile  # noqa: F401 - Fixture
from test_recordings import R, aufnahme, beginnen, bibliothek, fertig, hochgeladen, ordner, stueck, ton

ARTEN = pytest.mark.parametrize("art", ["symlink", "hardlink"])


@pytest.mark.parametrize("welcher", ["recordings", "unfinished"])
def test_ordner_ist_eine_verknuepfung(client, auth_headers, ws, tmp_path, welcher):
    ort = ordner(ws) if welcher == "recordings" else ordner(ws) / "unfinished"
    if ort.is_dir():
        ort.rename(tmp_path / "beiseite")
    ort.parent.mkdir(parents=True, exist_ok=True)
    ziel = tmp_path / "ziel"
    ziel.mkdir()
    (ziel / f"{'a' * 32}.flac").write_bytes(b"fremd")
    ort.symlink_to(ziel)
    try:
        assert code(beginnen(client, auth_headers, ton())) == (409, "recording_failed") and bibliothek(client, auth_headers) == []
        assert client.get(f"{P}/file", params={"rel": f"tonstudio/recordings/{'a' * 32}.flac"}, headers=auth_headers).status_code == 404
        assert [p.name for p in ziel.iterdir()] == [f"{'a' * 32}.flac"]
    finally:
        ort.unlink()


@ARTEN
@pytest.mark.parametrize("n", [0, 1])
def test_stueck_landet_nie_in_einer_fremden_datei(client, auth_headers, ws, fremd, vor_dem_oeffnen, art, n):
    pcm = ton()
    x = beginnen(client, auth_headers, pcm).json()["recording_id"]
    if n:
        stueck(client, auth_headers, x, 0, teile(pcm)[0])
    vor_dem_oeffnen("raw.pcm", lambda _: verknuepfen(art, fremd, ordner(ws) / "unfinished" / x / "raw.pcm"), schreibend=True)
    assert code(stueck(client, auth_headers, x, n, teile(pcm)[n])) == (404, "recording_not_found")


@ARTEN
def test_rohdaten_sind_schon_eine_verknuepfung(client, auth_headers, ws, fremd, art):
    x = hochgeladen(client, auth_headers, ton())
    verknuepfen(art, fremd, ordner(ws) / "unfinished" / x / "raw.pcm")
    assert code(fertig(client, auth_headers, x)) == (404, "recording_not_found") and bibliothek(client, auth_headers) == []


@ARTEN
@pytest.mark.parametrize("wo", ["ready/audio.flac", "ziel"])
def test_ziel_wird_vor_ffmpeg_ausgetauscht(client, auth_headers, monkeypatch, ws, fremd, art, wo):
    from backend import export_convert
    x, echt = hochgeladen(client, auth_headers, ton()), export_convert.run
    ort = ordner(ws) / f"{x}.flac" if wo == "ziel" else ordner(ws) / "unfinished" / x / wo

    async def dazwischen(*args, **mehr):
        if args[0] == "ffmpeg":
            verknuepfen(art, fremd, ort)
        return await echt(*args, **mehr)
    monkeypatch.setattr(export_convert, "run", dazwischen)
    r = fertig(client, auth_headers, x)
    if wo == "ziel":          # Das Umbenennen ersetzt nur die Verknüpfung.
        assert r.status_code == 200 and (ws / r.json()["source_rel"]).read_bytes()[:4] == b"fLaC"
    else:
        assert code(r) == (500, "export_failed") and bibliothek(client, auth_headers) == []


def test_fertige_datei_wird_zur_verknuepfung(client, auth_headers, ws, fremd):
    a = aufnahme(client, auth_headers)
    verknuepfen("symlink", fremd, ws / a["source_rel"])
    assert client.get(f"{P}/file", params={"rel": a["source_rel"]}, headers=auth_headers).status_code == 404 and bibliothek(client, auth_headers) == []


def test_begleitdatei_folgt_keiner_verknuepfung(client, auth_headers, ws, fremd):
    x = hochgeladen(client, auth_headers, ton())
    (ordner(ws) / f"{x}.json").symlink_to(fremd)
    assert fertig(client, auth_headers, x).json()["name"] == "Gesang" and not (ordner(ws) / f"{x}.json").is_symlink()
    assert client.delete(f"{R}/{x}", headers=auth_headers).status_code == 200
