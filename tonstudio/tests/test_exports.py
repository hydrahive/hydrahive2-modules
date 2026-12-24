"""K3, Server: Mixdown in Stücken annehmen, umwandeln, herunterladen. Alle Klänge rechnet der Test selbst. Grenzen: test_exports_limits.py."""
from __future__ import annotations

import asyncio
import json
import math
import struct
import subprocess
from pathlib import Path

import pytest

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
TEIL = 60_000          # kleine Stücke, damit ein kurzer Ton mehrere hat


@pytest.fixture(autouse=True)
def kleine_stuecke(monkeypatch):
    from backend import export_parts, exports
    for modul in (exports, export_parts):
        monkeypatch.setattr(modul, "PART_BYTES", TEIL)


def ton(sekunden: float = 1.0, rate: int = 48000, laut: float = 0.5) -> bytes:
    """Links 440 Hz, rechts 1000 Hz halb so laut, als s24le"""
    out = bytearray()
    for i in range(round(sekunden * rate)):
        for hz, amp in ((440, laut), (1000, laut / 2)):
            out += round(amp * 8388607 * math.sin(2 * math.pi * hz * i / rate)).to_bytes(3, "little", signed=True)
    return bytes(out)


def lied(client, kopf, projekt=P) -> str:
    return client.post(f"{projekt}/songs", json={"title": "Lied"}, headers=kopf).json()["id"]


def anlegen(client, kopf, song, pcm: bytes, **mehr):
    body = {"song_id": song, "name": "Mein Mix", "format": "wav", "bits": 24, "bitrate": 320, "sample_rate": 48000, "frames": len(pcm) // 6, **mehr}
    return client.post(f"{P}/exports", json=body, headers=kopf)


def stueck(client, kopf, export_id, n, daten: bytes):
    return client.put(f"{P}/exports/{export_id}/parts/{n}", content=daten, headers={**kopf, "Content-Type": "application/octet-stream"})


def teile(pcm: bytes) -> list[bytes]:
    return [pcm[i:i + TEIL] for i in range(0, len(pcm), TEIL)]


def ganz(client, kopf, song, pcm, **mehr) -> dict:
    r = anlegen(client, kopf, song, pcm, **mehr)
    assert r.status_code == 200 and r.json()["part_bytes"] == TEIL, r.text
    export_id, summe = r.json()["export_id"], 0
    for n, daten in enumerate(teile(pcm)):
        summe += len(daten)
        r = stueck(client, kopf, export_id, n, daten)
        assert r.status_code == 200 and r.json() == {"received_bytes": summe}, r.text
    r = client.post(f"{P}/exports/{export_id}/finish", headers=kopf)
    assert r.status_code == 200, r.text
    return r.json()


def code(r) -> tuple:
    return r.status_code, r.json()["detail"]["code"]


def roh(datei: Path, art="s24le") -> bytes:
    return subprocess.run(["ffmpeg", "-v", "error", "-i", str(datei), "-f", art, "-"], capture_output=True, check=True).stdout


def probe(datei: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(datei)], capture_output=True, check=True)
    d = json.loads(out.stdout)
    return {**d["streams"][0], "titel": {k.lower(): v for k, v in d["format"].get("tags", {}).items()}.get("title"), "dauer": float(d["format"]["duration"])}


def pegel(werte) -> float:
    return 20 * math.log10(math.sqrt(sum(v * v for v in werte) / len(werte)))


@pytest.mark.parametrize("rate", [44100, 48000])
@pytest.mark.parametrize("art", ["wav", "flac"])
def test_24_bit_kommt_wertgleich_zurueck(client, auth_headers, tmp_path, art, rate):
    pcm = ton(rate=rate)
    e = ganz(client, auth_headers, lied(client, auth_headers), pcm, format=art, sample_rate=rate)
    r = client.get(f"{P}/exports/{e['export_id']}/file", headers=auth_headers)
    assert r.status_code == 200 and len(r.content) == e["bytes"] and r.headers["content-type"] == f"audio/{art}"
    assert r.headers["content-disposition"] == f"attachment; filename*=utf-8''Mein%20Mix.{art}"
    datei = tmp_path / f"x.{art}"
    datei.write_bytes(r.content)
    info = probe(datei)
    assert info["codec_name"] == {"wav": "pcm_s24le", "flac": "flac"}[art] and int(info["sample_rate"]) == rate and info["channels"] == 2
    assert int(info["bits_per_raw_sample"] or 24) == 24 if art == "flac" else info["bits_per_sample"] == 24
    assert info["titel"] == "Mein Mix" and roh(datei) == pcm


@pytest.mark.parametrize("art", ["wav", "flac"])
def test_16_bit_mit_dither(client, auth_headers, tmp_path, art):
    # Ein Ton unter der kleinsten Stufe von 16 Bit: Ohne Dither käme nur Stille heraus.
    pcm = ton(laut=0.4 / 32768)
    e = ganz(client, auth_headers, lied(client, auth_headers), pcm, format=art, bits=16)
    datei = tmp_path / f"x.{art}"
    datei.write_bytes(client.get(f"{P}/exports/{e['export_id']}/file", headers=auth_headers).content)
    info = probe(datei)
    assert info["codec_name"] == {"wav": "pcm_s16le", "flac": "flac"}[art] and info["sample_fmt"] == "s16"
    werte = struct.unpack(f"<{len(pcm) // 3}h", roh(datei, "s16le"))
    links = werte[::2]
    anteil = 2 * sum(v * math.sin(2 * math.pi * 440 * i / 48000) for i, v in enumerate(links)) / len(links)
    assert {-1, 0, 1} <= set(links) <= set(range(-3, 4)) and anteil == pytest.approx(0.4, abs=0.04), "der Ton steckt im Rauschen"


@pytest.mark.parametrize("rate", [44100, 48000])
@pytest.mark.parametrize("bitrate", [192, 256, 320])
def test_mp3_pegel_dauer_und_feste_bitrate(client, auth_headers, tmp_path, bitrate, rate):
    pcm = ton(2, rate)
    e = ganz(client, auth_headers, lied(client, auth_headers), pcm, format="mp3", bitrate=bitrate, sample_rate=rate)
    datei = tmp_path / "x.mp3"
    datei.write_bytes(client.get(f"{P}/exports/{e['export_id']}/file", headers=auth_headers).content)
    info = probe(datei)
    assert info["codec_name"] == "mp3" and int(info["bit_rate"]) == bitrate * 1000 and info["dauer"] == pytest.approx(2, abs=0.06) and info["titel"] == "Mein Mix"
    werte = struct.unpack(f"<{len(d := roh(datei, 'f32le')) // 4}f", d)
    leiser = 0.26 if bitrate == 192 else 0          # so viel nimmt LAME bei 192 kbit/s von sich aus zurück
    for seite, soll in ((0, 0.5), (1, 0.25)):
        mitte = werte[seite::2][rate // 2:rate * 3 // 2]
        assert pegel(mitte) == pytest.approx(20 * math.log10(soll / math.sqrt(2)) - leiser, abs=0.1)


def test_eintrag_liste_und_loeschen(client, auth_headers, ws):
    song, pcm = lied(client, auth_headers), ton(0.5)
    a, b = ganz(client, auth_headers, song, pcm), ganz(client, auth_headers, song, pcm, format="mp3", name="  Zweiter\n\x00Mix\u202e ")
    assert set(a) == {"export_id", "song_id", "name", "format", "bits", "bitrate", "sample_rate", "duration", "bytes", "created_at", "created_by"}
    assert (a["song_id"], a["duration"], a["created_by"], b["name"]) == (song, 0.5, "testuser", "Zweiter Mix")
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [b, a], "neueste zuerst"
    ordner = ws / "tonstudio" / "songs" / song / "exports"
    assert sorted(x.name for x in (ordner / a["export_id"]).iterdir()) == ["audio.wav", "export.json"] and not list((ordner / "unfinished").iterdir())
    assert client.post(f"{P}/exports/{a['export_id']}/finish", headers=auth_headers).json() == a, "noch einmal fertigstellen ändert nichts"
    assert code(stueck(client, auth_headers, a["export_id"], 0, pcm[:TEIL])) == (404, "export_not_found")
    assert client.delete(f"{P}/exports/{a['export_id']}", headers=auth_headers).json() == {"ok": True}
    assert code(client.delete(f"{P}/exports/{a['export_id']}", headers=auth_headers)) == (404, "export_not_found")
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [b]


def test_stuecke_doppelt_falsch_und_fehlend(client, auth_headers, tmp_path):
    pcm = ton(0.5)
    t, x = teile(pcm), anlegen(client, auth_headers, lied(client, auth_headers), pcm).json()["export_id"]
    assert len(t) == 3 and len(t[2]) < TEIL
    r = stueck(client, auth_headers, x, 1, t[1])
    assert code(r) == (409, "part_order") and r.json()["detail"]["params"]["next_part"] == 0
    assert code(stueck(client, auth_headers, x, 0, t[0] + b"x")) == (413, "part_too_large")
    r = stueck(client, auth_headers, x, 0, t[0][:-1])
    assert code(r) == (422, "part_too_small") and r.json()["detail"]["params"]["expected_bytes"] == TEIL
    assert code(stueck(client, auth_headers, x, 0, b"")) == (422, "part_too_small")
    for _ in range(2):
        assert stueck(client, auth_headers, x, 0, t[0]).json() == {"received_bytes": TEIL}
    assert stueck(client, auth_headers, x, 1, t[1]).json() == {"received_bytes": 2 * TEIL}
    assert stueck(client, auth_headers, x, 0, bytes(TEIL)).json() == {"received_bytes": 2 * TEIL}, "ein altes Stück ändert nichts"
    r = client.post(f"{P}/exports/{x}/finish", headers=auth_headers)
    assert code(r) == (409, "parts_missing") and r.json()["detail"]["params"]["next_part"] == 2
    assert code(stueck(client, auth_headers, x, 2, t[2] + b"x")) == (413, "part_too_large")
    assert code(stueck(client, auth_headers, x, 3, t[0])) == (422, "part_unknown")
    assert stueck(client, auth_headers, x, -1, t[0]).status_code == 422
    for _ in range(2):
        assert stueck(client, auth_headers, x, 2, t[2]).json() == {"received_bytes": len(pcm)}
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [], "Angefangenes steht nicht in der Liste"
    assert client.post(f"{P}/exports/{x}/finish", headers=auth_headers).status_code == 200
    datei = tmp_path / "x.wav"
    datei.write_bytes(client.get(f"{P}/exports/{x}/file", headers=auth_headers).content)
    assert roh(datei) == pcm


def test_abgebrochenes_und_uebergrosses_stueck_ohne_laengenangabe(client, auth_headers, ws):
    from backend import export_parts, exports
    pcm = ton(0.5)
    x = anlegen(client, auth_headers, song := lied(client, auth_headers), pcm).json()["export_id"]
    ordner = ws / "tonstudio" / "songs" / song / "exports" / "unfinished" / x
    gelesen = 0

    async def endlos():
        nonlocal gelesen
        while True:
            gelesen += 1000
            yield bytes(1000)

    async def reisst_ab():
        yield pcm[:1000]
        raise ConnectionError

    def schicken(koerper):
        return asyncio.run(export_parts.add_part(export_parts.Goal(PROJECT_ID, x, "testuser"), 0, "", koerper))
    with pytest.raises(exports.ExportError, match="zu groß"):
        schicken(endlos())
    assert gelesen == TEIL + 1000, "bricht beim Lesen ab"
    with pytest.raises(ConnectionError):
        schicken(reisst_ab())
    assert [f.name for f in ordner.iterdir()] == ["order.json"], "nichts bleibt liegen"
    (ordner / "mix.pcm").write_bytes(b"halb")          # Absturz mitten im Schreiben
    for n, daten in enumerate(teile(pcm)):
        assert stueck(client, auth_headers, x, n, daten).status_code == 200
    assert (ordner / "mix.pcm").read_bytes() == pcm


def test_fremdes_projekt_und_ohne_anmeldung(client, auth_headers, other_headers):
    pcm = ton(0.1)
    song = lied(client, auth_headers)
    fertig, offen = ganz(client, auth_headers, song, pcm)["export_id"], anlegen(client, auth_headers, song, pcm).json()["export_id"]
    eigenes = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}"
    assert client.get(f"{P}/exports", headers=other_headers).status_code == 404 and client.get(f"{P}/exports").status_code == 401
    for basis, soll in ((P, "project_not_found"), (eigenes, "export_not_found")):
        for x in (fertig, offen):
            r = [client.get(f"{basis}/exports/{x}/file", headers=other_headers), client.delete(f"{basis}/exports/{x}", headers=other_headers),
                 client.post(f"{basis}/exports/{x}/finish", headers=other_headers), client.put(f"{basis}/exports/{x}/parts/0", content=pcm, headers=other_headers)]
            assert [code(y) for y in r] == [(404, soll)] * 4
    body = {"song_id": song, "name": "x", "format": "wav", "sample_rate": 48000, "frames": 10}
    assert code(client.post(f"{eigenes}/exports", json=body, headers=other_headers)) == (404, "song_not_found")
    assert client.get(f"{eigenes}/exports", headers=other_headers).json() == []
    token = auth_headers["Authorization"].split()[1]
    assert client.get(f"{P}/exports/{fertig}/file?token={token}").status_code == 200 and client.get(f"{P}/exports/{fertig}/file").status_code == 401
    assert client.get(f"{P}/exports?token={token}").status_code == 401, "nur der Download nimmt das Token aus der Adresse"


def test_exporte_gehen_mit_dem_song_in_den_papierkorb_und_zurueck(client, auth_headers):
    song, pcm = lied(client, auth_headers), ton(0.1)
    e, offen = ganz(client, auth_headers, song, pcm), anlegen(client, auth_headers, song, pcm).json()["export_id"]
    assert client.delete(f"{P}/songs/{song}", headers=auth_headers).status_code == 200
    assert client.get(f"{P}/exports", headers=auth_headers).json() == []
    assert code(client.get(f"{P}/exports/{e['export_id']}/file", headers=auth_headers)) == (404, "export_not_found")
    assert code(stueck(client, auth_headers, offen, 0, pcm)) == (404, "export_not_found") and code(anlegen(client, auth_headers, song, pcm)) == (404, "song_not_found")
    assert client.post(f"{P}/trash/{song}/restore", headers=auth_headers).status_code == 200
    assert client.get(f"{P}/exports", headers=auth_headers).json() == [e]
    assert stueck(client, auth_headers, offen, 0, pcm).status_code == 200 and client.post(f"{P}/exports/{offen}/finish", headers=auth_headers).status_code == 200


@pytest.mark.parametrize("x", ["unfinished", "a" * 31, "A" * 32, "%2e%2e", "..%2f..%2fsong.json", "a" * 32, "ä" * 32])
def test_kaputte_ids(client, auth_headers, x):
    anlegen(client, auth_headers, lied(client, auth_headers), ton(0.1))
    for r in (client.get(f"{P}/exports/{x}/file", headers=auth_headers), client.delete(f"{P}/exports/{x}", headers=auth_headers),
              client.post(f"{P}/exports/{x}/finish", headers=auth_headers), stueck(client, auth_headers, x, 0, b"x")):
        assert r.status_code in (404, 405), r.text


@pytest.mark.parametrize(("name", "datei"), [
    ("../../etc/passwd", "_.._etc_passwd.wav"), ('a"b\r\nX: y', "a_b X_ y.wav"), ("...", "Mixdown.wav"), ("", "Mixdown.wav"), ("Größe 🎚", "Größe 🎚.wav"), ("x" * 200, "x" * 120 + ".wav")])
def test_name_der_datei_beim_herunterladen(client, auth_headers, name, datei):
    from urllib.parse import unquote
    e = ganz(client, auth_headers, lied(client, auth_headers), ton(0.1), name=name)
    kopf = client.get(f"{P}/exports/{e['export_id']}/file", headers=auth_headers).headers["content-disposition"]
    assert unquote(kopf.split("filename")[1].removeprefix("*=utf-8''").removeprefix("=").strip('"')) == datei
