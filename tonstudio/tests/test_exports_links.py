"""K3, Server: Wer im Workspace schreiben darf, schiebt Verknüpfungen unter, auch genau zwischen Prüfung und Benutzung.
Die „fremde“ Datei darf sich nie ändern, und ihr Inhalt darf nirgends im Download stehen."""
# ruff: noqa: F811 - Fixtures kommen aus _links.py
from __future__ import annotations

import gc
import os
import shutil

import pytest
from _links import aufraeumen, fremd, verknuepfen, vor_dem_oeffnen  # noqa: F401 - Fixtures
from test_exports import P, TEIL, anlegen, code, ganz, kleine_stuecke, lied, stueck, teile, ton  # noqa: F401 - Fixture

PCM = ton(0.5)


@pytest.fixture
def song(client, auth_headers):
    return lied(client, auth_headers)


@pytest.fixture
def exporte(ws, song):
    return ws / "tonstudio" / "songs" / song / "exports"


def angefangen(client, kopf, song, stuecke=3) -> str:
    x = anlegen(client, kopf, song, PCM).json()["export_id"]
    for n, daten in enumerate(teile(PCM)[:stuecke]):
        assert stueck(client, kopf, x, n, daten).status_code == 200
    return x


def fertigstellen(client, kopf, x):
    return client.post(f"{P}/exports/{x}/finish", headers=kopf)


def herunterladen(client, kopf, x, **mehr):
    return client.get(f"{P}/exports/{x}/file", headers={**kopf, **mehr})


def nichts_fremdes(r, fremd):
    """Ein Export mit dem eigenen Klang oder ein bekannter Fehler"""
    inhalt = fremd.read_bytes()
    assert not any(inhalt[i:i + 32] in r.content for i in range(0, len(inhalt), 5000)), "fremder Inhalt im Download"
    assert PCM in r.content if r.status_code == 200 else code(r) == (404, "export_not_found")


@pytest.fixture
def vor_ffmpeg(monkeypatch):
    from backend import export_convert

    def setzen(tat):
        echt = export_convert.run

        async def dazwischen(*args, **mehr):
            if args[0] == "ffmpeg":
                tat()
            return await echt(*args, **mehr)
        monkeypatch.setattr(export_convert, "run", dazwischen)
    return setzen


@pytest.mark.parametrize("art", ["symlink", "hardlink"])
def test_1_ziel_wird_vor_ffmpeg_ausgetauscht(client, auth_headers, song, exporte, fremd, vor_ffmpeg, art):
    x = angefangen(client, auth_headers, song)
    vor_ffmpeg(lambda: verknuepfen(art, fremd, exporte / "unfinished" / x / "ready" / "audio.wav"))
    assert code(fertigstellen(client, auth_headers, x)) == (500, "export_failed")
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)
    assert client.get(f"{P}/exports", headers=auth_headers).json() == []


@pytest.mark.parametrize("art", ["symlink", "hardlink"])
def test_2_quelle_wird_vor_ffmpeg_ausgetauscht(client, auth_headers, song, exporte, fremd, vor_ffmpeg, art):
    x = angefangen(client, auth_headers, song)
    vor_ffmpeg(lambda: verknuepfen(art, fremd, exporte / "unfinished" / x / "mix.pcm"))
    assert fertigstellen(client, auth_headers, x).status_code == 200
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)


@pytest.mark.parametrize("art", ["symlink", "hardlink"])
def test_2_quelle_ist_schon_vorher_eine_verknuepfung(client, auth_headers, song, exporte, fremd, art):
    x = angefangen(client, auth_headers, song)
    verknuepfen(art, fremd, exporte / "unfinished" / x / "mix.pcm")
    assert code(fertigstellen(client, auth_headers, x)) == (404, "export_not_found")


@pytest.mark.parametrize("wohin", ["ordner", "datei", "nirgends"])
def test_3_ready_ist_schon_eine_verknuepfung(client, auth_headers, song, exporte, fremd, tmp_path, wohin):
    x = angefangen(client, auth_headers, song)
    (exporte / "unfinished" / x / "ready").symlink_to({"ordner": tmp_path, "datei": fremd, "nirgends": tmp_path / "weg"}[wohin])
    assert fertigstellen(client, auth_headers, x).status_code == 200, "nur die Verknüpfung selbst verschwindet"
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)
    assert [d.name for d in tmp_path.iterdir()] == ["fremd"]


@pytest.mark.parametrize("art", ["voll", "symlink", "datei"])
def test_4_platz_des_fertigen_exports_ist_belegt(client, auth_headers, song, exporte, fremd, tmp_path, vor_ffmpeg, art):
    x = angefangen(client, auth_headers, song)

    def belegen():
        if art == "voll":
            (exporte / x).mkdir()
            (exporte / x / "da").write_text("x")
        elif art == "symlink":
            (exporte / x).symlink_to(tmp_path)
        else:
            (exporte / x).write_text("x")
    vor_ffmpeg(belegen)
    assert code(fertigstellen(client, auth_headers, x)) == (500, "export_failed")
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [] and [d.name for d in tmp_path.iterdir()] == ["fremd"]
    assert client.delete(f"{P}/exports/{x}", headers=auth_headers).status_code == 200


@pytest.mark.parametrize("n", [0, 1])
@pytest.mark.parametrize("art", ["symlink", "hardlink"])
def test_5_stueck_landet_nie_in_einer_fremden_datei(client, auth_headers, song, exporte, fremd, vor_dem_oeffnen, art, n):
    x = angefangen(client, auth_headers, song, n)
    mix = exporte / "unfinished" / x / "mix.pcm"
    vor_dem_oeffnen("mix.pcm", lambda _: verknuepfen(art, fremd, mix), schreibend=True)
    assert code(stueck(client, auth_headers, x, n, teile(PCM)[n])) == (404, "export_not_found")


def test_5_harter_link_liegt_schon_da(client, auth_headers, song, exporte, tmp_path):
    x = angefangen(client, auth_headers, song, 0)
    kurz = tmp_path / "kurz"
    kurz.write_bytes(b"fremd")
    verknuepfen("hardlink", kurz, exporte / "unfinished" / x / "mix.pcm")
    assert code(stueck(client, auth_headers, x, 0, teile(PCM)[0])) == (404, "export_not_found") and kurz.read_bytes() == b"fremd"


@pytest.mark.parametrize("wann", ["beim Oeffnen", "nach der Pruefung"])
@pytest.mark.parametrize("art", ["symlink", "hardlink"])
def test_6_download_liefert_nur_die_gepruefte_datei(client, auth_headers, monkeypatch, song, exporte, fremd, vor_dem_oeffnen, art, wann):
    from backend import exports
    x = ganz(client, auth_headers, song, PCM)["export_id"]
    datei, echt = exporte / x / "audio.wav", exports.finished
    if wann == "beim Oeffnen":
        vor_dem_oeffnen("audio.wav", lambda _: verknuepfen(art, fremd, datei))
    else:
        def danach(*args):
            gefunden = echt(*args)
            verknuepfen(art, fremd, datei)
            return gefunden
        monkeypatch.setattr(exports, "finished", danach)
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)
    monkeypatch.setattr(exports, "finished", echt)
    assert code(herunterladen(client, auth_headers, x)) == (404, "export_not_found")
    assert client.get(f"{P}/exports", headers=auth_headers).json() == []


def test_6_teilbereiche_wie_bisher(client, auth_headers, song):
    x = ganz(client, auth_headers, song, PCM)["export_id"]
    alles = herunterladen(client, auth_headers, x)
    assert alles.headers["accept-ranges"] == "bytes" and int(alles.headers["content-length"]) == len(alles.content)
    r = herunterladen(client, auth_headers, x, Range="bytes=100-299")
    assert r.status_code == 206 and r.content == alles.content[100:300] and r.headers["content-range"] == f"bytes 100-299/{len(alles.content)}"
    assert herunterladen(client, auth_headers, x, Range="bytes=-50").content == alles.content[-50:]
    mehrere = herunterladen(client, auth_headers, x, Range="bytes=0-9,500-509")
    assert mehrere.status_code == 206 and alles.content[500:510] in mehrere.content
    assert herunterladen(client, auth_headers, x, Range="bytes=999999999-").status_code == 416
    assert herunterladen(client, auth_headers, x, Range="bytes=0-9", **{"If-Range": alles.headers["etag"]}).status_code == 206


def _fremder_ordner(ordner, tmp_path, fremd):
    """Derselbe Aufbau an fremder Stelle, mit fremdem Klang. ``ordner`` wird zur Verknüpfung dorthin."""
    anderswo = tmp_path / "anderswo"
    shutil.copytree(ordner, anderswo, symlinks=True)
    for f in anderswo.rglob("*"):
        if f.name in ("mix.pcm", "audio.wav"):
            f.write_bytes(fremd.read_bytes()[:f.stat().st_size])
    stand = {f: f.read_bytes() for f in anderswo.rglob("*") if f.is_file()}
    ordner.rename(tmp_path / "beiseite")
    ordner.symlink_to(anderswo)
    return lambda: {f: f.read_bytes() for f in anderswo.rglob("*") if f.is_file()} == stand


WEGE = {"song": "", "exports": "exports", "unfinished": "exports/unfinished", "id": "exports/unfinished/{x}", "ready": "exports/unfinished/{x}/ready"}


@pytest.mark.parametrize("welcher", WEGE)
def test_ordner_wird_vor_ffmpeg_ausgetauscht(client, auth_headers, song, exporte, fremd, tmp_path, vor_ffmpeg, welcher):
    x, gleich = angefangen(client, auth_headers, song), []
    ordner = exporte.parent / WEGE[welcher].format(x=x)
    vor_ffmpeg(lambda: gleich.append(_fremder_ordner(ordner, tmp_path, fremd)))
    r = fertigstellen(client, auth_headers, x)
    assert code(r) in ((404, "export_not_found"), (500, "export_failed")) and gleich[0]()
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)
    ordner.unlink()


@pytest.mark.parametrize("welcher", ["song", "exports", "unfinished", "id"])
def test_ordner_wird_beim_schreiben_eines_stuecks_ausgetauscht(client, auth_headers, song, exporte, fremd, tmp_path, vor_dem_oeffnen, welcher):
    x, gleich = angefangen(client, auth_headers, song, 1), []
    ordner = exporte.parent / WEGE[welcher].format(x=x)
    vor_dem_oeffnen("mix.pcm", lambda _: gleich.append(_fremder_ordner(ordner, tmp_path, fremd)), schreibend=True)
    r = stueck(client, auth_headers, x, 1, teile(PCM)[1])
    assert (r.status_code == 200 or code(r) == (404, "export_not_found")) and gleich[0](), "geschrieben wird nur in den geprüften Ordner"
    assert code(fertigstellen(client, auth_headers, x)) == (404, "export_not_found")
    ordner.unlink()


@pytest.mark.parametrize("welcher", ["song", "exports", "id"])
def test_ordner_wird_beim_herunterladen_ausgetauscht(client, auth_headers, song, exporte, fremd, tmp_path, vor_dem_oeffnen, welcher):
    x = ganz(client, auth_headers, song, PCM)["export_id"]
    ordner = exporte.parent / {"song": "", "exports": "exports", "id": f"exports/{x}"}[welcher]
    vor_dem_oeffnen("audio.wav", lambda _: _fremder_ordner(ordner, tmp_path, fremd))
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)
    ordner.unlink()


@pytest.mark.parametrize("fremdes", ["ordner", "verknuepfung"])
def test_ready_wird_kurz_vor_dem_umbenennen_ausgetauscht(client, auth_headers, monkeypatch, song, exporte, fremd, tmp_path, fremdes):
    """Das letzte Fenster: Der Inhalt ist geprüft, unter dem Namen liegt beim Umbenennen aber etwas anderes."""
    x, echt = angefangen(client, auth_headers, song), os.rename

    def dazwischen(a, b, **mehr):
        if a == "ready" and b == x:
            ready = exporte / "unfinished" / x / "ready"
            echt(ready, tmp_path / "beiseite")
            if fremdes == "ordner":
                shutil.copytree(tmp_path / "beiseite", ready)
                (ready / "audio.wav").write_bytes(fremd.read_bytes())
            else:
                ready.symlink_to(tmp_path)
        return echt(a, b, **mehr)
    monkeypatch.setattr(os, "rename", dazwischen)
    assert code(fertigstellen(client, auth_headers, x)) == (500, "export_failed")
    monkeypatch.setattr(os, "rename", echt)
    assert not os.path.lexists(exporte / x) and client.get(f"{P}/exports", headers=auth_headers).json() == []
    nichts_fremdes(herunterladen(client, auth_headers, x), fremd)
    assert (tmp_path / "beiseite").is_dir()


def test_nichts_bleibt_offen(client, auth_headers, song, exporte, fremd, vor_ffmpeg):
    """Gelungene, gescheiterte und gelöschte Exporte, Downloads ganz und in Teilen: Danach sind so viele Dateien offen wie vorher."""
    def runde():
        x = angefangen(client, auth_headers, song)
        assert code(stueck(client, auth_headers, x, 0, b"zu kurz")) == (422, "part_too_small")
        assert fertigstellen(client, auth_headers, x).status_code == 200
        for kopf in ({}, {"Range": "bytes=0-9"}, {"Range": "bytes=999999999-"}):
            herunterladen(client, auth_headers, x, **kopf)
        client.get(f"{P}/exports", headers=auth_headers)
        client.delete(f"{P}/exports/{x}", headers=auth_headers)
        y = angefangen(client, auth_headers, song)
        verknuepfen("symlink", fremd, exporte / "unfinished" / y / "mix.pcm")
        assert fertigstellen(client, auth_headers, y).status_code == 404
        client.delete(f"{P}/exports/{y}", headers=auth_headers)
    runde()
    gc.collect()
    vorher = len(os.listdir("/dev/fd"))
    for _ in range(8):
        runde()
    gc.collect()
    assert len(os.listdir("/dev/fd")) <= vorher


def test_benannte_roehre_haelt_nichts_an(client, auth_headers, song, exporte):
    """Eine FIFO zu öffnen wartet sonst ewig, und das unter der Song-Sperre."""
    x = angefangen(client, auth_headers, song)
    (exporte / "unfinished" / x / "mix.pcm").unlink()
    os.mkfifo(exporte / "unfinished" / x / "mix.pcm")
    assert code(fertigstellen(client, auth_headers, x)) == (404, "export_not_found")
    assert code(stueck(client, auth_headers, x, 0, teile(PCM)[0])) == (404, "export_not_found")
