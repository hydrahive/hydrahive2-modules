"""K4, Server: Export-Paket nach SPEC.md §5.3. Jedes Paket wird wieder ausgepackt und mit dem verglichen, was hineinging."""
from __future__ import annotations

import asyncio
import io
import json
import os
import re
import struct
import time
import zipfile
from pathlib import Path

import pytest
from test_exports import P, TEIL, code, kleine_stuecke, lied, probe, roh, teile, ton  # noqa: F401 - Fixture

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

MIDI = b"MThd" + struct.pack(">IHHH", 6, 0, 1, 960) + b"MTrk" + struct.pack(">I", 4) + b"\x00\xff\x2f\x00"
ABSCHNITTE = [{"name": "Strophe 1", "kind": "verse", "t_start": 0, "t_end": 0.25}, {"name": "Refrain", "kind": "chorus", "t_start": 0.25, "t_end": 0.5}]
MIX = {"kind": "mix"}


def spur(name: str, *ids: str, kind: str = "track") -> dict:
    return {"kind": kind, "name": name, "track_ids": list(ids) or ["t1"]}


def bestellen(client, kopf, song, frames=24000, files=None, **mehr):
    body = {"song_id": song, "name": "Mein Lied", "audio": "wav", "bits": 24, "sample_rate": 48000, "frames": frames, "song_version": 3, "bpm": 92.5,
            "files": [MIX, spur("Gesang"), spur("Bass", "t2")] if files is None else files, **mehr}
    return client.post(f"{P}/packages", json=body, headers=kopf)


def schicken(client, kopf, export_id, i, pcm) -> None:
    for n, daten in enumerate(teile(pcm)):
        r = client.put(f"{P}/packages/{export_id}/files/{i}/parts/{n}", content=daten, headers=kopf)
        assert r.status_code == 200, r.text
    assert r.json() == {"received_bytes": len(pcm)}


def fertig(client, kopf, export_id):
    return client.post(f"{P}/packages/{export_id}/finish", headers=kopf)


def packen(client, kopf, song, klaenge, score=None, **mehr) -> tuple[dict, zipfile.ZipFile]:
    r = bestellen(client, kopf, song, len(klaenge[0]) // 6, **mehr)
    assert r.status_code == 200, r.text
    x = r.json()["export_id"]
    for i in reversed(range(len(klaenge))):          # die Reihenfolge der Dateien ist frei
        schicken(client, kopf, x, i, klaenge[i])
    if score:
        assert client.put(f"{P}/packages/{x}/score", content=score, headers=kopf).json() == {"bytes": len(score)}
    e = fertig(client, kopf, x)
    assert e.status_code == 200, e.text
    datei = client.get(f"{P}/exports/{x}/file", headers=kopf)
    assert datei.status_code == 200 and datei.headers["content-type"] == "application/zip" and len(datei.content) == e.json()["bytes"]
    archiv = zipfile.ZipFile(io.BytesIO(datei.content))
    assert archiv.testzip() is None and sorted(archiv.namelist()) == sorted(set(archiv.namelist()))
    return e.json(), archiv


@pytest.fixture
def song(client, auth_headers):
    return lied(client, auth_headers)


@pytest.mark.parametrize(("art", "rate"), [("wav", 48000), ("flac", 44100)])
def test_paket_ganz(client, auth_headers, tmp_path, ws, song, art, rate):
    klaenge = [ton(0.5, rate, laut) for laut in (0.5, 0.3, 0.1)]
    e, z = packen(client, auth_headers, song, klaenge, MIDI, audio=art, sample_rate=rate, key="A-Moll", loudness=-14.1, sections=ABSCHNITTE,
                  lyrics="\r\n[Strophe 1]\r\nHallo Grüße\u202e\x00\r\n\r\n", lyrics_version=7)
    pfade = [f"mix.{art}", f"stems/01 Gesang.{art}", f"stems/02 Bass.{art}"]
    assert sorted(z.namelist()) == sorted([*pfade, "score.mid", "lyrics.md", "manifest.json", "markers.json"])
    for pfad, pcm, titel in zip(pfade, klaenge, ("Mein Lied", "Mein Lied – Gesang", "Mein Lied – Bass"), strict=True):
        datei = tmp_path / f"x.{art}"
        datei.write_bytes(z.read(pfad))
        assert roh(datei) == pcm, pfad
        assert probe(datei)["titel"] == titel and int(probe(datei)["sample_rate"]) == rate
    assert z.read("score.mid") == MIDI and z.read("lyrics.md").decode() == "[Strophe 1]\nHallo Grüße\n"
    m = json.loads(z.read("manifest.json"))
    assert m == {"format": "hydrahive.song-export", "format_version": 1, "title": "Mein Lied", "song_id": song, "song_version": 3, "bpm": 92.5, "key": "A-Moll",
                 "duration": 0.5, "loudness": -14.1, "sample_rate": rate, "bits": 24, "sections": ABSCHNITTE, "lyrics_version": 7, "files": [
                     {"path": pfade[0], "kind": "mix", "name": "", "track_ids": []}, {"path": pfade[1], "kind": "track", "name": "Gesang", "track_ids": ["t1"]},
                     {"path": pfade[2], "kind": "track", "name": "Bass", "track_ids": ["t2"]}, {"path": "score.mid", "kind": "score"},
                     {"path": "lyrics.md", "kind": "lyrics"}, {"path": "markers.json", "kind": "markers"}]}
    assert json.loads(z.read("markers.json"))["markers"] == ABSCHNITTE
    # In der Liste steht es wie jeder andere Export, vom Angefangenen bleibt nichts.
    assert (e["format"], e["name"], e["duration"]) == ("zip", "Mein Lied", 0.5) and client.get(f"{P}/exports", headers=auth_headers).json() == [e]
    ordner = ws / "tonstudio" / "songs" / song / "exports"
    assert sorted(x.name for x in (ordner / e["export_id"]).iterdir()) == ["export.json", "package.zip"] and not list((ordner / "unfinished").iterdir())
    assert fertig(client, auth_headers, e["export_id"]).json() == e, "noch einmal fertigstellen ändert nichts"
    assert client.delete(f"{P}/exports/{e['export_id']}", headers=auth_headers).json() == {"ok": True}


def test_ohne_noten_text_und_abschnitte(client, auth_headers, song):
    _, z = packen(client, auth_headers, song, [ton(0.1)], files=[MIX], lyrics=" \n ", lyrics_version=3)
    assert sorted(z.namelist()) == ["manifest.json", "markers.json", "mix.wav"]
    m = json.loads(z.read("manifest.json"))
    assert m["key"] is None and m["loudness"] is None and m["sections"] == [] == json.loads(z.read("markers.json"))["markers"]


def test_dateinamen_sind_harmlos_und_verschieden(client, auth_headers, song):
    namen = ["../../etc/x", "Gesang", "Gesang", "", "a\\b:c*?\"<>|\x00\u202e", "...", "Ü" * 200, "🎸" * 100]
    _, z = packen(client, auth_headers, song, [ton(0.05)] * 9, files=[*map(spur, namen), MIX])
    stems = [n for n in z.namelist() if n.startswith("stems/")]
    assert stems == ["stems/01 _.._etc_x.wav", "stems/02 Gesang.wav", "stems/03 Gesang.wav", "stems/04.wav", "stems/05 a_b_c______.wav", "stems/06.wav",
                     f"stems/07 {'Ü' * 80}.wav", f"stems/08 {'🎸' * 50}.wav"]
    assert all(len(n.split("/")[-1].encode()) < 255 for n in stems), "länger darf ein Dateiname nicht sein"
    assert "mix.wav" in z.namelist()


@pytest.mark.parametrize("falsch", [
    {"files": []}, {"files": [spur("a")]}, {"files": [MIX, MIX]}, {"files": [MIX] + [spur("a")] * 65}, {"audio": "mp3"}, {"frames": 0}, {"bpm": 0}, {"song_version": 0},
    {"sections": [{"t_start": 1, "t_end": 1}]}, {"sections": [ABSCHNITTE[0]] * 201}, {"lyrics": "x" * 100_001}, {"lyrics_version": 0}, {"files": [{"kind": "weg"}, MIX]}, {"song_id": "../x"}],
    ids=lambda f: str(f)[:40])
def test_unbekannte_angaben(client, auth_headers, song, falsch):
    assert bestellen(client, auth_headers, song, **falsch).status_code == 422


def test_groesse_und_laenge(client, auth_headers, song):
    assert code(bestellen(client, auth_headers, song, 3600 * 48000 + 1, files=[MIX])) == (422, "export_too_long")
    viele = [MIX] + [spur("a")] * 64
    assert code(bestellen(client, auth_headers, song, 600 * 48000, files=viele)) == (422, "package_too_large")
    assert bestellen(client, auth_headers, song, 180 * 48000, files=viele).status_code == 200, "64 Spuren mit 3 Minuten"


def test_stuecke_und_fehlendes(client, auth_headers, song):
    pcm = ton(0.5)
    x = bestellen(client, auth_headers, song).json()["export_id"]
    weg = lambda i, n, daten=pcm[:TEIL]: client.put(f"{P}/packages/{x}/files/{i}/parts/{n}", content=daten, headers=auth_headers)  # noqa: E731
    assert code(weg(3, 0)) == (422, "part_unknown") and code(weg(0, 3)) == (422, "part_unknown") and code(weg(1, 1)) == (409, "part_order")
    assert code(weg(0, 0, pcm[:TEIL] + b"x")) == (413, "part_too_large") and code(weg(0, 0, b"x")) == (422, "part_too_small")
    schicken(client, auth_headers, x, 0, pcm)
    assert weg(1, 0).status_code == 200
    r = fertig(client, auth_headers, x)
    assert code(r) == (409, "parts_missing") and (r.json()["detail"]["params"]["file"], r.json()["detail"]["params"]["next_part"]) == (1, 1)
    # Einzelne Exporte und Pakete lassen sich nicht über die Adresse des anderen weiterführen.
    assert code(client.post(f"{P}/exports/{x}/finish", headers=auth_headers)) == (404, "export_not_found")
    assert code(client.put(f"{P}/exports/{x}/parts/0", content=pcm[:TEIL], headers=auth_headers)) == (404, "export_not_found")
    einzeln = client.post(f"{P}/exports", json={"song_id": song, "format": "wav", "sample_rate": 48000, "frames": 10}, headers=auth_headers).json()["export_id"]
    assert code(fertig(client, auth_headers, einzeln)) == (404, "export_not_found")


def test_noten_werden_geprueft_und_ersetzt(client, auth_headers, song):
    from backend import scores
    x = bestellen(client, auth_headers, song, 2400, files=[MIX]).json()["export_id"]
    noten = lambda daten: client.put(f"{P}/packages/{x}/score", content=daten, headers=auth_headers)  # noqa: E731
    assert code(noten(b"kein MIDI")) == (422, "score_rejected") and code(noten(MIDI[:-2])) == (422, "score_rejected")
    assert code(noten(b"x" * (scores.MAX_BYTES + 1))) == (413, "score_rejected")
    laenger = MIDI[:10] + struct.pack(">H", 1) + MIDI[12:]
    assert noten(MIDI).status_code == noten(laenger).status_code == 200
    schicken(client, auth_headers, x, 0, ton(0.05))
    assert fertig(client, auth_headers, x).status_code == 200
    z = zipfile.ZipFile(io.BytesIO(client.get(f"{P}/exports/{x}/file", headers=auth_headers).content))
    assert z.read("score.mid") == laenger
    assert code(noten(MIDI)) == (404, "export_not_found")


def test_rohdaten_verschwinden_unterwegs(client, auth_headers, song, ws, monkeypatch):
    from backend import export_package
    echt, stand = export_package.convert, []

    async def schauen(order, source, target):
        ordner = ws / "tonstudio" / "songs" / song / "exports" / "unfinished" / x
        stand.append(sorted(p.name for p in ordner.glob("*.pcm")))
        await echt(order, source, target)
    monkeypatch.setattr(export_package, "convert", schauen)
    x = bestellen(client, auth_headers, song, 2400).json()["export_id"]
    for i in range(3):
        schicken(client, auth_headers, x, i, ton(0.05))
    assert fertig(client, auth_headers, x).status_code == 200
    assert stand == [["0.pcm", "1.pcm", "2.pcm"], ["1.pcm", "2.pcm"], ["2.pcm"]]


def test_gescheitert_nennt_was_noch_einmal_kommen_muss(client, auth_headers, song, monkeypatch):
    from backend import export_convert, export_package
    echt, aufrufe = export_package.convert, []

    async def einmal_kaputt(order, source, target):
        aufrufe.append(order.name)
        if len(aufrufe) == 2:
            raise export_convert.failed()
        await echt(order, source, target)
    monkeypatch.setattr(export_package, "convert", einmal_kaputt)
    x, pcm = bestellen(client, auth_headers, song, 2400).json()["export_id"], ton(0.05)
    for i in range(3):
        schicken(client, auth_headers, x, i, pcm)
    assert code(fertig(client, auth_headers, x)) == (500, "export_failed")
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [], "nichts Halbes in der Liste"
    r = fertig(client, auth_headers, x)
    assert code(r) == (409, "parts_missing") and r.json()["detail"]["params"]["file"] == 0
    schicken(client, auth_headers, x, 0, pcm)
    assert fertig(client, auth_headers, x).status_code == 200


def test_im_loeschen_gepackt(client, auth_headers, song, monkeypatch, ws):
    from backend import export_package, exports
    echt = export_package.convert

    async def mittendrin(order, source, target):
        await asyncio.to_thread(exports.delete, PROJECT_ID, x)
        await echt(order, source, target)
    monkeypatch.setattr(export_package, "convert", mittendrin)
    x = bestellen(client, auth_headers, song, 2400).json()["export_id"]
    for i in range(3):
        schicken(client, auth_headers, x, i, ton(0.05))
    assert code(fertig(client, auth_headers, x)) == (404, "export_not_found")
    assert not list((ws / "tonstudio" / "songs" / song / "exports" / "unfinished").iterdir())


@pytest.mark.parametrize("was", ["score.mid", "0.pcm", "order.json"])
def test_verknuepfungen_fuehren_nirgendwohin(client, auth_headers, song, ws, tmp_path, was):
    pcm = ton(0.05)
    x = bestellen(client, auth_headers, song, 2400, files=[MIX]).json()["export_id"]
    schicken(client, auth_headers, x, 0, pcm)
    ordner = ws / "tonstudio" / "songs" / song / "exports" / "unfinished" / x
    fremd = tmp_path / "fremd"
    fremd.write_bytes({"score.mid": MIDI, "0.pcm": pcm, "order.json": (ordner / "order.json").read_bytes()}[was])
    (ordner / was).unlink(missing_ok=True)
    (ordner / was).symlink_to(fremd)
    vorher = fremd.read_bytes()
    assert fertig(client, auth_headers, x).status_code in (404, 409, 500)
    if was == "score.mid":
        assert client.put(f"{P}/packages/{x}/score", content=MIDI, headers=auth_headers).status_code == 200 and not (ordner / was).is_symlink()
    assert fremd.read_bytes() == vorher and client.get(f"{P}/exports", headers=auth_headers).json() == []


def test_vergroesserte_bestellung_gilt_nicht(client, auth_headers, song, ws):
    x = bestellen(client, auth_headers, song, 2400, files=[MIX]).json()["export_id"]
    datei = ws / "tonstudio" / "songs" / song / "exports" / "unfinished" / x / "order.json"
    datei.write_text(json.dumps({**json.loads(datei.read_text()), "frames": 3601 * 48000}))
    assert code(client.put(f"{P}/packages/{x}/files/0/parts/0", content=b"x", headers=auth_headers)) == (404, "export_not_found")


def test_solange_stuecke_kommen_verfaellt_nichts(client, auth_headers, song, ws):
    """Ein großes Paket braucht über eine langsame Leitung länger als zwei Stunden. Nach einem Tag ist trotzdem Schluss."""
    x = bestellen(client, auth_headers, song, 2400).json()["export_id"]
    ordner = ws / "tonstudio" / "songs" / song / "exports" / "unfinished" / x

    def altern(bestellt, stueck):
        order = json.loads((ordner / "order.json").read_text())
        (ordner / "order.json").write_text(json.dumps({**order, "started": time.time() - bestellt}))
        for datei in ordner.glob("*.pcm"):
            os.utime(datei, (time.time() - stueck,) * 2)
        client.get(f"{P}/exports", headers=auth_headers)
        return ordner.is_dir()
    schicken(client, auth_headers, x, 0, ton(0.05))
    assert altern(4 * 3600, 7100)
    schicken(client, auth_headers, x, 1, ton(0.05))
    assert altern(23 * 3600, 60)
    assert not altern(25 * 3600, 60)
    x = bestellen(client, auth_headers, song, 2400).json()["export_id"]
    ordner = ordner.with_name(x)
    schicken(client, auth_headers, x, 0, ton(0.05))
    assert not altern(4 * 3600, 7300)


def test_platz_auf_der_platte(client, auth_headers, song, monkeypatch):
    """Reicht er für das Packen nicht, scheitert schon die Bestellung."""
    from collections import namedtuple

    from backend import exports
    from backend.export_orders import Package
    order = Package(name="x", audio="wav", sample_rate=48000, frames=48000 * 60, song_id=song, created_by="testuser", started=0, song_version=1, bpm=120, files=[MIX, spur("a")])
    frei = namedtuple("frei", "free")
    monkeypatch.setattr(exports.shutil, "disk_usage", lambda _: frei(order.peak_bytes + exports.KEEP_FREE_BYTES - 1))
    r = bestellen(client, auth_headers, song, 48000 * 60, files=[MIX, spur("a")])
    assert code(r) == (507, "disk_full")
    monkeypatch.setattr(exports.shutil, "disk_usage", lambda _: frei(order.peak_bytes + exports.KEEP_FREE_BYTES))
    assert bestellen(client, auth_headers, song, 48000 * 60, files=[MIX, spur("a")]).status_code == 200


def test_mehr_als_vier_gb_bleiben_lesbar():
    """Ein Eintrag über 4 GB braucht ZIP64. Geprüft wird die Entscheidung dafür, nicht mit echten 4 GB."""
    from backend.export_package import _entry
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        with z.open(_entry("gross.wav", 5 * 1000 ** 3, pack=False), "w") as f:
            f.write(b"kurz")
    assert zipfile.ZipFile(io.BytesIO(out.getvalue())).read("gross.wav") == b"kurz" and b"\x01\x00\x10\x00" in out.getvalue()


def test_grenze_des_liedtexts_steht_im_browser_gleich():
    from backend.export_orders import MAX_LYRICS
    from backend.song_model import SongIn
    text = (Path(__file__).parents[1] / "frontend" / "core" / "lyrics.ts").read_text("utf-8")
    assert int(re.search(r"MAX_LYRICS = ([\d_]+)", text)[1]) == MAX_LYRICS
    laenge = int(re.search(r"MAX_MARK = (\d+)", text)[1])
    teil = {"id": "s1", "name": "A", "kind": "verse", "tick_start": 0, "tick_end": 1920}
    assert SongIn.model_validate({"title": "x", "sections": [{**teil, "lyrics_section": "🎵" * laenge}]})
    with pytest.raises(ValueError):
        SongIn.model_validate({"title": "x", "sections": [{**teil, "lyrics_section": "🎵" * (laenge + 1)}]})


def test_fremde_kommen_nicht_heran(client, auth_headers, song):
    x = bestellen(client, auth_headers, song, 2400, files=[MIX]).json()["export_id"]
    fremd = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/packages/{x}"
    for projekt, kopf in ((fremd, auth_headers), (f"{P}/packages/{x}", {})):
        for r in (client.put(f"{projekt}/files/0/parts/0", content=b"x", headers=kopf), client.put(f"{projekt}/score", content=MIDI, headers=kopf),
                  client.post(f"{projekt}/finish", headers=kopf)):
            assert r.status_code in (401, 403, 404)
