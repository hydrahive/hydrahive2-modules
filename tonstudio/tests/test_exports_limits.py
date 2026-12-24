"""K3, Server: Grenzen, Verfall und Umwandlung der Exporte."""
from __future__ import annotations

import asyncio
import json
import time
from collections import namedtuple

import pytest
from _hh_isolation import remove_test_tree
from test_exports import P, anlegen, code, ganz, kleine_stuecke, lied, roh, stueck, ton  # noqa: F401 - Fixture

from conftest import PROJECT_ID

ECHT = 16 * 1024 * 1024


@pytest.fixture
def song(client, auth_headers):
    return lied(client, auth_headers)


@pytest.mark.parametrize("falsch", [
    {"format": "ogg"}, {"bits": 32}, {"bitrate": 128}, {"sample_rate": 96000}, {"frames": 0}, {"frames": -1}, {"frames": 1.5}, {"name": "x" * 201}, {"song_id": "../x"}], ids=str)
def test_unbekannte_angaben(client, auth_headers, song, falsch):
    assert anlegen(client, auth_headers, song, ton(0.1), **falsch).status_code == 422


def test_hoechstens_60_minuten(client, auth_headers, song):
    assert anlegen(client, auth_headers, song, b"", frames=3600 * 44100, sample_rate=44100).status_code == 200
    r = anlegen(client, auth_headers, song, b"", frames=3600 * 44100 + 1, sample_rate=44100)
    assert code(r) == (422, "export_too_long") and "60 Minuten" in r.json()["detail"]["params"]["message"]


def test_mehr_als_64_mb_in_echten_stuecken(client, auth_headers, monkeypatch, ws, song):
    """Vier Minuten sind 69 MB. Kein Stück ist größer, als der nginx des Kerns durchlässt."""
    from backend import export_parts, exports
    for modul in (exports, export_parts):
        monkeypatch.setattr(modul, "PART_BYTES", ECHT)
    pcm = ton(1) * 240
    r = anlegen(client, auth_headers, song, pcm).json()
    assert r["part_bytes"] == 16 * 1024 * 1024 and len(pcm) > 64 * 1024 * 1024
    for n in range(5):
        assert stueck(client, auth_headers, r["export_id"], n, pcm[n * ECHT:(n + 1) * ECHT]).status_code == 200
    e = client.post(f"{P}/exports/{r['export_id']}/finish", headers=auth_headers).json()
    assert e["duration"] == 240 and roh(ws / "tonstudio" / "songs" / song / "exports" / e["export_id"] / "audio.wav") == pcm


def test_zwei_angefangene_je_nutzer_und_abbrechen(client, auth_headers, song):
    a, b = (anlegen(client, auth_headers, song, ton(0.1)).json()["export_id"] for _ in range(2))
    r = anlegen(client, auth_headers, song, ton(0.1))
    assert code(r) == (409, "exports_open") and set(r.json()["detail"]["params"]["export_ids"]) == {a, b}
    assert client.delete(f"{P}/exports/{a}", headers=auth_headers).status_code == 200
    assert anlegen(client, auth_headers, song, ton(0.1)).status_code == 200


def test_weiterfuehren_darf_nur_wer_begonnen_hat(client, auth_headers, song):
    from backend import exports
    x = anlegen(client, auth_headers, song, ton(0.1)).json()["export_id"]
    with pytest.raises(exports.ExportError) as e:
        exports.opened(PROJECT_ID, x, "kollegin")
    assert e.value.code == "export_not_found"
    order = exports.opened(PROJECT_ID, x, "testuser")[1]
    assert exports.begin(PROJECT_ID, order.model_copy(update={"created_by": "kollegin"})), "ihre Exporte zählen eigen"


def test_angefangenes_verfaellt_nach_zwei_stunden_auch_im_papierkorb(client, auth_headers, ws, song):
    from backend import exports
    zweiter = lied(client, auth_headers)
    alt, weg = anlegen(client, auth_headers, song, ton(0.1)).json()["export_id"], anlegen(client, auth_headers, zweiter, ton(0.1)).json()["export_id"]
    client.delete(f"{P}/songs/{zweiter}", headers=auth_headers)
    ordner = [ws / "tonstudio" / wo / s / "exports" / "unfinished" / x for wo, s, x in (("songs", song, alt), ("trash", zweiter, weg))]

    def altern(sekunden):
        for d in ordner:
            order = json.loads((d / "order.json").read_text())
            (d / "order.json").write_text(json.dumps({**order, "started": time.time() - sekunden}))
    altern(7100)
    client.get(f"{P}/exports", headers=auth_headers)
    assert all(d.is_dir() for d in ordner)
    altern(7300)
    exports.busy.add(alt)
    try:
        client.get(f"{P}/exports", headers=auth_headers)
        assert ordner[0].is_dir(), "wird gerade umgewandelt"
    finally:
        exports.busy.clear()
    assert code(stueck(client, auth_headers, alt, 0, ton(0.1))) == (404, "export_not_found")
    client.get(f"{P}/exports", headers=auth_headers)
    assert not any(d.exists() for d in ordner)


def test_zu_wenig_platz_auf_der_platte(client, auth_headers, monkeypatch, song):
    from backend import exports
    pcm = ton(0.1)
    order = exports.Order(song_id=song, format="wav", sample_rate=48000, frames=len(pcm) // 6, created_by="x", started=0)
    frei = [exports.KEEP_FREE_BYTES + order.total + order.out_bytes]
    monkeypatch.setattr(exports.shutil, "disk_usage", lambda _: namedtuple("U", "free")(frei[0]))
    assert anlegen(client, auth_headers, song, pcm).status_code == 200
    r = anlegen(client, auth_headers, song, pcm)
    assert code(r) == (507, "disk_full"), "der erste hat seinen Platz schon vergeben"


@pytest.mark.parametrize("grenze", ["MAX_STORED", "MAX_STORED_BYTES"])
def test_volle_ablage_nennt_was_zu_loeschen_ist(client, auth_headers, monkeypatch, song, grenze):
    from backend import exports
    pcm = ton(0.5)
    a, b = ganz(client, auth_headers, song, pcm, name="Alt"), ganz(client, auth_headers, song, pcm, name="Neu")
    monkeypatch.setattr(exports, grenze, 2 if grenze == "MAX_STORED" else a["bytes"] * 2 + 100)
    r = anlegen(client, auth_headers, song, pcm)
    assert code(r) == (409, "exports_full") and r.json()["detail"]["params"]["export_ids"][0] == a["export_id"]
    assert "„Alt“ (WAV, 0,1 MB)" in r.json()["detail"]["params"]["message"]
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [b, a], "nichts verschwindet von selbst"
    for x in r.json()["detail"]["params"]["export_ids"]:
        client.delete(f"{P}/exports/{x}", headers=auth_headers)
    assert anlegen(client, auth_headers, song, pcm).status_code == 200


def test_groesste_dateien_bleiben_unter_der_schaetzung(client, auth_headers, song):
    """Rauschen lässt sich nicht packen: So groß wird FLAC im schlimmsten Fall."""
    import random

    from backend import exports
    pcm = random.Random(1).randbytes(6 * 48000 * 20)
    for art, bits in (("wav", 24), ("flac", 24), ("flac", 16), ("mp3", 24)):
        e = ganz(client, auth_headers, song, pcm, format=art, bits=bits)
        order = exports.Order(song_id=song, format=art, bits=bits, sample_rate=48000, frames=48000 * 20, created_by="x", started=0)
        assert e["bytes"] <= order.out_bytes, art


def _bereit(client, auth_headers, song, anzahl=1):
    pcm, ids = ton(0.1), []
    for _ in range(anzahl):
        ids.append(anlegen(client, auth_headers, song, pcm).json()["export_id"])
        assert stueck(client, auth_headers, ids[-1], 0, pcm).status_code == 200
    return ids


def test_ffmpeg_scheitert_oder_haengt_dann_noch_einmal(client, auth_headers, monkeypatch, ws, song):
    from backend import export_convert
    [x] = _bereit(client, auth_headers, song)
    echt, fristen = export_convert.run, []

    async def kaputt(*args, timeout, **mehr):
        fristen.append(timeout)
        if len(fristen) == 1:
            return 1, b""
        raise TimeoutError
    monkeypatch.setattr(export_convert, "run", kaputt)
    for _ in range(2):
        assert code(client.post(f"{P}/exports/{x}/finish", headers=auth_headers)) == (500, "export_failed")
    assert fristen[0] == pytest.approx(60.02) and client.get(f"{P}/exports", headers=auth_headers).json() == []
    monkeypatch.setattr(export_convert, "run", echt)
    assert client.post(f"{P}/exports/{x}/finish", headers=auth_headers).status_code == 200


def test_zwei_umwandlungen_zugleich_und_doppeltes_fertigstellen(client, auth_headers, monkeypatch, song):
    from backend import export_convert, exports
    ids = _bereit(client, auth_headers, song, 2)
    monkeypatch.setattr(exports, "MAX_OPEN", 3)
    ids += _bereit(client, auth_headers, song)
    monkeypatch.setattr(export_convert, "_converting", asyncio.Semaphore(export_convert.MAX_CONVERTING))
    echt, laeuft, rufe, meist = export_convert.run, 0, 0, 0

    async def gezaehlt(*args, timeout, **mehr):
        nonlocal laeuft, rufe, meist
        laeuft, rufe = laeuft + 1, rufe + 1
        meist = max(meist, laeuft)
        await asyncio.sleep(0.2)
        try:
            return await echt(*args, timeout=timeout, **mehr)
        finally:
            laeuft -= 1
    monkeypatch.setattr(export_convert, "run", gezaehlt)

    async def alle():
        # Der erste Aufruf bricht ab, die Umwandlung läuft trotzdem weiter.
        weg = asyncio.create_task(export_convert.finish(PROJECT_ID, ids[0], "testuser"))
        await asyncio.sleep(0.1)
        weg.cancel()
        return await asyncio.gather(*(export_convert.finish(PROJECT_ID, x, "testuser") for x in [*ids, ids[0]]))
    fertig = asyncio.run(alle())
    assert [e.export_id for e in fertig] == [*ids, ids[0]] and rufe == 3 and meist == 2


@pytest.mark.parametrize("weg", ["export", "song"])
def test_waehrend_der_umwandlung_geloescht(client, auth_headers, monkeypatch, song, weg):
    from backend import export_convert, exports, songs
    [x] = _bereit(client, auth_headers, song)
    echt = export_convert.run

    async def dazwischen(*args, timeout, **mehr):
        out = await echt(*args, timeout=timeout, **mehr)
        if weg == "export":
            exports.delete(PROJECT_ID, x)
        else:
            songs.trash(PROJECT_ID, song)
        return out
    monkeypatch.setattr(export_convert, "run", dazwischen)
    assert code(client.post(f"{P}/exports/{x}/finish", headers=auth_headers)) == (404, "export_not_found")
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [] and not exports.busy


def test_verknuepfungen_fuehren_nicht_hinaus(client, auth_headers, ws, song, tmp_path):
    e = ganz(client, auth_headers, song, ton(0.1))
    ordner = ws / "tonstudio" / "songs" / song / "exports"
    geheim = tmp_path / "geheim"
    geheim.write_text("x")
    (ordner / e["export_id"] / "audio.wav").unlink()
    (ordner / e["export_id"] / "audio.wav").symlink_to(geheim)
    assert client.get(f"{P}/exports/{e['export_id']}/file", headers=auth_headers).status_code == 404
    remove_test_tree(ordner)
    ordner.symlink_to(tmp_path)
    assert client.get(f"{P}/exports", headers=auth_headers).json() == []
    assert code(anlegen(client, auth_headers, song, ton(0.1))) == (409, "export_failed")
    ordner.unlink()
