"""Wer im Workspace schreiben darf, tauscht Dateien gegen Verknüpfungen, auch genau zwischen Prüfung und Öffnen. Der Inhalt
einer Datei außerhalb des Projekts darf nie beim Nutzer oder beim Musik-Anbieter ankommen."""
# ruff: noqa: F811 - Fixtures kommen aus anderen Testdateien
from __future__ import annotations

import gc
import json
import os
import shutil

import pytest
from _hh_isolation import remove_test_tree
from _links import aufraeumen, fremd, vor_dem_oeffnen  # noqa: F401 - Fixtures
from test_produce import _fertig, _order, _template, anbieter  # noqa: F401 - Fixture
from test_soundfonts_own import _bank

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
KLANG = b"ID3" + bytes(range(256)) * 40


@pytest.fixture
def klang(ws):
    datei = ws / "media" / "audio" / "strophe.wav"
    datei.parent.mkdir(parents=True, exist_ok=True)
    datei.write_bytes(KLANG)
    yield datei
    remove_test_tree(ws / "media")


def holen(client, kopf, rel="media/audio/strophe.wav", **mehr):
    return client.get(f"{P}/file", params={"rel": rel}, headers={**kopf, **mehr})


def tauschen(datei, ziel):
    datei.unlink()
    datei.symlink_to(ziel)


def test_datei_wird_vor_dem_oeffnen_getauscht(client, auth_headers, klang, fremd, vor_dem_oeffnen):
    vor_dem_oeffnen("strophe.wav", lambda _: tauschen(klang, fremd))
    r = holen(client, auth_headers)
    assert r.status_code == 404 and fremd.read_bytes()[:64] not in r.content


def test_ordner_wird_vor_dem_oeffnen_getauscht(client, auth_headers, klang, fremd, tmp_path, vor_dem_oeffnen):
    anderswo = tmp_path / "anderswo"
    anderswo.mkdir()
    shutil.copy(fremd, anderswo / "strophe.wav")

    def tat(_):
        klang.parent.rename(tmp_path / "beiseite")
        klang.parent.symlink_to(anderswo)
    vor_dem_oeffnen("strophe.wav", tat)
    r = holen(client, auth_headers)
    assert fremd.read_bytes()[:64] not in r.content and (r.status_code == 404 or r.content == KLANG)
    klang.parent.unlink()


def test_ehrliche_wege_bleiben(client, auth_headers, ws, klang):
    """Verknüpfungen innerhalb des Projekts, harte Links (Sicherungen), Teilbereiche und Datei im Hauptordner"""
    ganz = holen(client, auth_headers)
    assert ganz.content == KLANG and ganz.headers["content-type"] in ("audio/x-wav", "audio/wav", "audio/vnd.wave")
    teil = holen(client, auth_headers, Range="bytes=100-199")
    assert teil.status_code == 206 and teil.content == KLANG[100:200]
    (klang.parent / "link.wav").symlink_to(klang)
    (ws / "media" / "ordner").symlink_to(klang.parent)
    os.link(klang, ws / "oben.wav")
    try:
        for rel in ("media/audio/link.wav", "media/ordner/strophe.wav", "oben.wav", "media/audio/../audio/strophe.wav"):
            assert holen(client, auth_headers, rel).content == KLANG, rel
    finally:
        (ws / "oben.wav").unlink()
    (klang.parent / "ordner.wav").mkdir()
    for rel in ("media/audio/ordner.wav", "media/audio/fehlt.wav", ".", "..", "/etc/x.wav"):
        assert holen(client, auth_headers, rel).status_code == 404, rel


def test_klangbank_wird_vor_dem_oeffnen_getauscht(client, auth_headers, ws, fremd, vor_dem_oeffnen):
    sid = _bank(client, auth_headers)
    datei = ws / "tonstudio" / "soundfonts" / f"{sid}.sf2"
    assert client.get(f"{P}/soundfonts/{sid}", headers=auth_headers).content == datei.read_bytes()
    vor_dem_oeffnen(f"{sid}.sf2", lambda _: tauschen(datei, fremd))
    r = client.get(f"{P}/soundfonts/{sid}", headers=auth_headers)
    assert r.status_code == 404 and fremd.read_bytes()[:64] not in r.content


def test_vorlage_geht_nie_mit_fremdem_inhalt_an_den_anbieter(client, auth_headers, ws, anbieter, fremd, vor_dem_oeffnen):
    rel = _template(client, auth_headers).json()["source_rel"]
    vor_dem_oeffnen(rel.rsplit("/", 1)[-1], lambda _: tauschen(ws / rel, fremd))
    _order(client, auth_headers, rel)
    [job] = _fertig(client, auth_headers)
    assert anbieter["calls"] == [] and job["state"] == "error" and "Vorlage" in job["message"]


@pytest.mark.parametrize("was", ["song", "version", "ordner"])
def test_fremde_song_dateien_werden_nicht_gelesen(client, auth_headers, ws, tmp_path, was):
    """Auch ohne Wettlauf: Eine Verknüpfung an der Stelle von song.json zeigte sonst Songs anderer Projekte."""
    song = client.post(f"{P}/songs", json={"title": "Eigener"}, headers=auth_headers).json()
    d = ws / "tonstudio" / "songs" / song["id"]
    assert client.put(f"{P}/songs/{song['id']}", json={**song, "title": "Zwei", "expected_version": 1}, headers=auth_headers).status_code == 200
    geheim = tmp_path / "geheim"
    shutil.copytree(d, geheim)
    for f in (geheim / "song.json", geheim / "versions" / "1.json"):
        f.write_text(json.dumps({**json.loads(f.read_text()), "title": "GEHEIM"}))
    if was == "ordner":
        d.rename(tmp_path / "beiseite")
        d.symlink_to(geheim)
    else:
        rel = "song.json" if was == "song" else "versions/1.json"
        tauschen(d / rel, geheim / rel)
    antworten = [client.get(f"{P}/songs/{song['id']}", headers=auth_headers), client.get(f"{P}/songs", headers=auth_headers),
                 client.get(f"{P}/songs/{song['id']}/versions", headers=auth_headers),
                 client.post(f"{P}/songs/{song['id']}/versions/1/restore", json={"expected_version": 2}, headers=auth_headers),
                 client.get(f"{P}/songs/{song['id']}", headers=auth_headers)]
    assert all("GEHEIM" not in r.text and r.status_code < 500 for r in antworten), [(r.status_code, r.text[:80]) for r in antworten]
    assert json.loads((geheim / "song.json").read_text())["title"] == "GEHEIM"
    d.unlink() if was == "ordner" else remove_test_tree(d)


def test_nichts_bleibt_offen(client, auth_headers, klang):
    def runde():
        for kopf in ({}, {"Range": "bytes=0-9"}, {"Range": "bytes=99999999-"}, {"Range": "quatsch"}):
            holen(client, auth_headers, **kopf)
        holen(client, auth_headers, "media/audio/fehlt.wav")
        client.get(f"{P}/songs", headers=auth_headers)
    runde()
    gc.collect()
    vorher = len(os.listdir("/dev/fd"))
    for _ in range(20):
        runde()
    gc.collect()
    assert len(os.listdir("/dev/fd")) <= vorher
