"""Eigene Klangbänke je Projekt: hochladen, prüfen, ausliefern, zuweisen, löschen (SPEC-STUDIO.md §7, A8).

Alle Klangbänke entstehen hier im Test aus leeren RIFF-Blöcken, es liegt keine fremde Datei im Repo.
"""
from __future__ import annotations

import hashlib
import io
import json
import struct

import pytest

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
OTHER = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}"
FEHLT = "f" * 32
PDTA = ("phdr", "pbag", "pmod", "pgen", "inst", "ibag", "imod", "igen", "shdr")


def _block(name: str, data: bytes, pad: bool = True) -> bytes:
    return name.encode() + struct.pack("<I", len(data)) + data + (b"\0" if pad and len(data) % 2 else b"")


def _liste(name: str, data: bytes, pad: bool = True) -> bytes:
    return _block("LIST", name.encode() + data, pad)


INFO = _liste("INFO", _block("ifil", struct.pack("<HH", 2, 4)))
SDTA = _liste("sdta", _block("smpl", b"\0\0" * 64))
SATZ = dict(zip(PDTA, (38, 4, 10, 4, 22, 4, 10, 4, 46)))     # Länge eines Eintrags je Tabelle


def _pdta(**anders: bytes) -> bytes:
    """Je Tabelle zwei Einträge: ein echter und der Abschluss, den das Format verlangt."""
    return _liste("pdta", b"".join(_block(n, anders.get(n, b"\0" * 2 * SATZ[n])) for n in PDTA))


PDTA_OK = _pdta()


def _riff(*parts: bytes, kennung: bytes = b"sfbk") -> bytes:
    body = kennung + b"".join(parts)
    return b"RIFF" + struct.pack("<I", len(body)) + body


GUT = _riff(INFO, SDTA, PDTA_OK)


def _upload(client, headers, data: bytes = GUT, name: str = "Flügel.sf2", base: str = P):
    files = {"file": (name, data, "application/octet-stream")}
    return client.post(f"{base}/soundfonts", files=files, headers=headers)


def _bank(client, headers, **kw) -> str:
    r = _upload(client, headers, **kw)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _song(sid: str, title: str = "Lied") -> dict:
    track = {"id": "t1", "kind": "midi", "name": "Klavier", "instrument": {"soundfont": sid}}
    return {"title": title, "tracks": [track]}


def _anlegen(client, headers, body: dict) -> dict:
    r = client.post(f"{P}/songs", json=body, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _speichern(client, headers, song: dict, **neu):
    body = {**song, **neu, "expected_version": song["version"]}
    return client.put(f"{P}/songs/{song['id']}", json=body, headers=headers)


def _code(r) -> str:
    return r.json()["detail"]["code"]


def _dateien(ws) -> list[str]:
    d = ws / "tonstudio" / "soundfonts"
    return sorted(p.name for p in d.iterdir()) if d.is_dir() else []


# ── Hochladen, Auflisten, Ausliefern ───────────────────────────────────────────

def test_hochladen_auflisten_ausliefern(client, auth_headers, ws):
    r = _upload(client, auth_headers)
    assert r.status_code == 200, r.text
    bank = r.json()
    sid = bank["id"]
    assert bank["name"] == "Flügel.sf2" and bank["size_bytes"] == len(GUT)
    assert bank["sha256"] == hashlib.sha256(GUT).hexdigest()
    assert bank["created_by"] == "testuser" and bank["created_at"].endswith("Z")
    assert _dateien(ws) == [f"{sid}.json", f"{sid}.sf2"]
    assert client.get(f"{P}/soundfonts", headers=auth_headers).json() == [bank]

    r = client.get(f"{P}/soundfonts/{sid}", headers=auth_headers)
    assert r.status_code == 200 and r.content == GUT
    assert r.headers["content-type"] == "application/octet-stream"
    assert "private" in r.headers["cache-control"] and "immutable" in r.headers["cache-control"]


@pytest.mark.parametrize("name,anzeige,ext", [
    ("../../../etc/boese.sf3", "boese.sf3", "sf3"),
    ("C:\\Klang\\Orgel.SF2", "Orgel.SF2", "sf2"),
    ("a" * 400 + ".sf2", "a" * 200, "sf2"),
])
def test_dateiname_wird_nie_zum_pfad(client, auth_headers, ws, name, anzeige, ext):
    r = _upload(client, auth_headers, name=name)
    assert r.status_code == 200, r.text
    assert r.json()["name"] == anzeige
    assert _dateien(ws) == [f"{r.json()['id']}.json", f"{r.json()['id']}.{ext}"]


def test_mitgelieferte_bank_besteht_die_pruefung():
    """FluidR3Mono hat hinter dem ungeraden sdta-Block kein Füllbyte. Solche Dateien sind verbreitet."""
    from backend import soundfont_check
    from backend.routes_sound import BUILTIN
    with BUILTIN.open("rb") as f:
        soundfont_check.check(f)


@pytest.mark.parametrize("pad", [True, False])
def test_ungerade_bloecke_mit_und_ohne_fuellbyte(pad):
    from backend import soundfont_check
    sdta = _liste("sdta", _block("smpl", b"\0" * 7, pad=False), pad=pad)
    soundfont_check.check(io.BytesIO(_riff(INFO, sdta, PDTA_OK)))


def _laenge(data: bytes, n: int) -> bytes:
    return data[:4] + struct.pack("<I", n) + data[8:]


@pytest.mark.parametrize("data", [
    pytest.param(b"", id="leer"),
    pytest.param(b"RIFF", id="nur-kennung"),
    pytest.param(b"<html>Anmeldung</html>" * 9, id="html"),
    pytest.param(_riff(INFO, SDTA, PDTA_OK, kennung=b"WAVE"), id="wav"),
    pytest.param(GUT[:-20], id="abgeschnitten"),
    pytest.param(GUT + b"\0" * 50, id="angehaengtes"),
    pytest.param(_laenge(GUT, 0xFFFFFFFF), id="laenge-riesig"),
    pytest.param(_laenge(GUT, 4), id="laenge-zu-klein"),
    pytest.param(_riff(SDTA, PDTA_OK), id="ohne-info"),
    pytest.param(_riff(INFO, PDTA_OK), id="ohne-sdta"),
    pytest.param(_riff(INFO, SDTA), id="ohne-pdta"),
    pytest.param(_riff(INFO, SDTA, _liste("pdta", _block("phdr", b"\0" * 4))), id="pdta-unvollstaendig"),
    pytest.param(_riff(INFO, PDTA_OK, SDTA), id="falsche-reihenfolge"),
    pytest.param(_riff(INFO, SDTA, _pdta(**dict.fromkeys(PDTA, b""))), id="tabellen-leer"),
    pytest.param(_riff(INFO, SDTA, _pdta(phdr=b"\0" * 38)), id="kein-instrument"),
    pytest.param(_riff(INFO, SDTA, _pdta(shdr=b"\0" * 46)), id="kein-klang"),
    pytest.param(_riff(INFO, SDTA, _pdta(igen=b"\0" * 6)), id="tabelle-abgeschnitten"),
    pytest.param(_riff(INFO, SDTA, b"LIST" + struct.pack("<I", 9999) + b"pdta"), id="block-laenger-als-datei"),
    pytest.param(_riff(*[_block("junk", b"")] * 5000, INFO, SDTA, PDTA_OK), id="endlos-viele-bloecke"),
])
def test_kaputte_dateien_werden_abgelehnt(client, auth_headers, ws, data):
    r = _upload(client, auth_headers, data=data)
    assert r.status_code == 400 and _code(r) == "soundfont_rejected"
    assert r.json()["detail"]["params"]["message"]
    assert _dateien(ws) == [], "nichts darf liegen bleiben"


def test_falsche_endung_und_fehlende_datei(client, auth_headers, ws):
    for r in (_upload(client, auth_headers, name="klang.exe"), _upload(client, auth_headers, name="sf2"),
              client.post(f"{P}/soundfonts", data={"file": "text"}, headers=auth_headers),
              client.post(f"{P}/soundfonts", json={}, headers=auth_headers),
              client.post(f"{P}/soundfonts", content=b"kaputt", headers={
                  **auth_headers, "Content-Type": "multipart/form-data"}),
              client.post(f"{P}/soundfonts", content=b"kaputt", headers={
                  **auth_headers, "Content-Type": "multipart/form-data; boundary=x"})):
        assert r.status_code == 400 and _code(r) == "soundfont_rejected"
    assert _dateien(ws) == []


def test_groesse_genau_am_limit_ok_eins_darueber_abgelehnt(client, auth_headers, ws, monkeypatch):
    from backend import soundfonts
    assert soundfonts.MAX_BYTES == 60 * 1024 * 1024
    monkeypatch.setattr(soundfonts, "MAX_BYTES", len(GUT))
    assert _upload(client, auth_headers).status_code == 200
    vorher = _dateien(ws)
    monkeypatch.setattr(soundfonts, "MAX_BYTES", len(GUT) - 1)
    r = _upload(client, auth_headers)
    assert r.status_code == 413 and _code(r) == "soundfont_rejected"
    assert _dateien(ws) == vorher


def test_zu_grosser_strom_wird_beim_lesen_abgebrochen(client, auth_headers, ws, monkeypatch):
    """Ohne Content-Length: Der Server hört auf zu lesen, statt erst alles auf die Platte zu legen."""
    from starlette.requests import Request

    from backend import soundfonts
    monkeypatch.setattr(soundfonts, "MAX_BYTES", 1000)
    geliefert = 0

    async def receive():
        nonlocal geliefert
        geliefert += 1
        kopf = b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.sf2"\r\n\r\n'
        return {"type": "http.request", "body": (kopf if geliefert == 1 else b"") + b"\0" * 50_000, "more_body": geliefert < 1000}

    async def lesen():
        scope = {"type": "http", "method": "POST", "headers": [(b"content-type", b"multipart/form-data; boundary=x")]}
        async with soundfonts.read_upload(Request(scope, receive)):
            pass

    import asyncio
    with pytest.raises(soundfonts.TooLarge):
        asyncio.run(lesen())
    assert geliefert <= 3


def test_nur_fuer_projektmitglieder(client, auth_headers, other_headers, ws):
    sid = _bank(client, auth_headers)
    assert _upload(client, other_headers).status_code == 404
    eine = f"{P}/soundfonts/{sid}"
    for methode, url in (("GET", f"{P}/soundfonts"), ("GET", eine), ("DELETE", eine)):
        r = client.request(methode, url, headers=other_headers)
        assert r.status_code == 404 and _code(r) == "project_not_found"
        assert client.request(methode, url).status_code == 401
    assert _upload(client, {}).status_code == 401
    # Eigenes Projekt, fremde Bank
    assert _code(client.get(f"{OTHER}/soundfonts/{sid}", headers=other_headers)) == "soundfont_not_found"
    assert _dateien(ws) == [f"{sid}.json", f"{sid}.sf2"]


def test_verweis_aus_dem_projekt_heraus_wird_nicht_ausgeliefert(client, auth_headers, ws, tmp_path):
    """Agenten dürfen im Workspace schreiben. Ein Symlink dort darf keine fremde Datei öffnen."""
    geheim = tmp_path / "geheim"
    geheim.write_text("geheim")
    sid = _bank(client, auth_headers)
    datei = ws / "tonstudio" / "soundfonts" / f"{sid}.sf2"
    datei.unlink()
    datei.symlink_to(geheim)
    assert client.get(f"{P}/soundfonts/{sid}", headers=auth_headers).status_code == 404
    assert client.get(f"{P}/soundfonts", headers=auth_headers).json() == []
    datei.unlink()


def test_kaputte_begleitdatei_stoert_die_liste_nicht(client, auth_headers, ws):
    gut, kaputt, leer = (_bank(client, auth_headers) for _ in range(3))
    d = ws / "tonstudio" / "soundfonts"
    (d / f"{kaputt}.json").write_text("{")
    (d / f"{leer}.json").write_text("[]")
    r = client.get(f"{P}/soundfonts", headers=auth_headers)
    assert r.status_code == 200 and [b["id"] for b in r.json()] == [gut]


# ── Zuweisen ───────────────────────────────────────────────────────────────────

def test_zuweisen_und_behalten(client, auth_headers):
    sid = _bank(client, auth_headers)
    song = _anlegen(client, auth_headers, _song(sid))
    gelesen = client.get(f"{P}/songs/{song['id']}", headers=auth_headers).json()
    assert gelesen["tracks"][0]["instrument"]["soundfont"] == sid


def test_unbekannte_bank_beim_anlegen_und_speichern(client, auth_headers):
    r = client.post(f"{P}/songs", json=_song(FEHLT), headers=auth_headers)
    assert r.status_code == 422 and _code(r) == "soundfont_missing"
    assert r.json()["detail"]["params"]["tracks"] == "Klavier"
    assert client.get(f"{P}/songs", headers=auth_headers).json() == []

    song = _anlegen(client, auth_headers, _song("builtin"))
    r = _speichern(client, auth_headers, song, tracks=_song(FEHLT)["tracks"])
    assert r.status_code == 422 and _code(r) == "soundfont_missing"
    assert client.get(f"{P}/songs/{song['id']}", headers=auth_headers).json()["version"] == 1


def test_bank_aus_fremdem_projekt_gilt_nicht(client, auth_headers, other_headers):
    fremd = _bank(client, other_headers, base=OTHER)
    assert _code(client.post(f"{P}/songs", json=_song(fremd), headers=auth_headers)) == "soundfont_missing"


# ── Löschen ────────────────────────────────────────────────────────────────────

def test_loeschen(client, auth_headers, ws):
    sid = _bank(client, auth_headers)
    assert client.delete(f"{P}/soundfonts/{sid}", headers=auth_headers).json() == {"ok": True}
    assert _dateien(ws) == []
    for weg in (sid, FEHLT, "builtin", "..%2F..%2Fsongs"):
        assert client.delete(f"{P}/soundfonts/{weg}", headers=auth_headers).status_code == 404


def test_loeschen_abgelehnt_solange_ein_song_sie_nutzt(client, auth_headers, ws):
    sid = _bank(client, auth_headers)
    offen = _anlegen(client, auth_headers, _song(sid, "Abendlied"))
    muell = _anlegen(client, auth_headers, _song(sid, "Zugabe"))
    _anlegen(client, auth_headers, _song("builtin", "Unbeteiligt"))
    assert client.delete(f"{P}/songs/{muell['id']}", headers=auth_headers).status_code == 200

    r = client.delete(f"{P}/soundfonts/{sid}", headers=auth_headers)
    assert r.status_code == 409 and _code(r) == "soundfont_in_use"
    assert r.json()["detail"]["params"]["titles"] == "„Abendlied“, „Zugabe“ (Papierkorb)"

    assert _speichern(client, auth_headers, offen, tracks=_song("builtin")["tracks"]).status_code == 200
    r = client.delete(f"{P}/soundfonts/{sid}", headers=auth_headers)
    assert r.json()["detail"]["params"]["titles"] == "„Zugabe“ (Papierkorb)"
    assert f"{sid}.sf2" in _dateien(ws)


def test_unlesbarer_song_mit_der_bank_schuetzt_sie(client, auth_headers, ws):
    """Im Zweifel nicht löschen."""
    sid = _bank(client, auth_headers)
    song = _anlegen(client, auth_headers, _song(sid))
    f = ws / "tonstudio" / "songs" / song["id"] / "song.json"
    f.write_text(f.read_text()[:-5])
    r = client.delete(f"{P}/soundfonts/{sid}", headers=auth_headers)
    assert r.status_code == 409 and song["id"][:8] in r.json()["detail"]["params"]["titles"]


def test_version_mit_geloeschter_bank_kommt_mit_ersatzklang_zurueck(client, auth_headers):
    """Eine neu hochgeladene Bank hat eine neue ID. Ohne Ersatz wären auch die Noten dieses Stands verloren."""
    sid = _bank(client, auth_headers)
    song = _anlegen(client, auth_headers, _song(sid))
    song = _speichern(client, auth_headers, song, title="Neu", tracks=_song("builtin")["tracks"]).json()
    assert client.delete(f"{P}/soundfonts/{sid}", headers=auth_headers).status_code == 200

    r = client.post(f"{P}/songs/{song['id']}/versions/1/restore", json={"expected_version": 2}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["soundfonts_replaced"] == ["Klavier"]
    gelesen = client.get(f"{P}/songs/{song['id']}", headers=auth_headers).json()
    assert gelesen["version"] == 3 and gelesen["tracks"][0]["instrument"]["soundfont"] == "builtin"
    assert "soundfonts_replaced" not in gelesen, "nur Hinweis der Antwort, nicht Teil des Songs"
    r = client.post(f"{P}/songs/{song['id']}/versions/2/restore", json={"expected_version": 3}, headers=auth_headers)
    assert r.json()["version"] == 4 and "soundfonts_replaced" not in r.json()


def test_schreibfehler_beim_hochladen_laesst_nichts_liegen(ws, monkeypatch):
    from backend import soundfonts, storage

    def voll(*_):
        raise OSError("Platte voll")
    monkeypatch.setattr(storage, "write_json", voll)
    with pytest.raises(OSError):
        soundfonts.add(PROJECT_ID, "a.sf2", io.BytesIO(GUT), user="x")
    assert _dateien(ws) == []


def test_anlegen_und_loeschen_warten_auf_die_song_sperre(client, auth_headers):
    """Sonst könnte eine Bank gelöscht werden, während ein Song sie gerade zugewiesen bekommt."""
    import threading

    from backend import soundfont_use, songs
    sid = _bank(client, auth_headers)
    for aufruf in (lambda: songs.create(PROJECT_ID, _song("builtin")), lambda: soundfont_use.delete(PROJECT_ID, sid)):
        faden = threading.Thread(target=aufruf)
        with songs.LOCK:
            faden.start()
            faden.join(0.3)
            assert faden.is_alive()
        faden.join(5)
        assert not faden.is_alive()


def test_begleitdatei_enthaelt_die_vereinbarten_felder(client, auth_headers, ws):
    sid = _bank(client, auth_headers)
    meta = json.loads((ws / "tonstudio" / "soundfonts" / f"{sid}.json").read_text("utf-8"))
    assert set(meta) == {"name", "size_bytes", "sha256", "created_at", "created_by"}
