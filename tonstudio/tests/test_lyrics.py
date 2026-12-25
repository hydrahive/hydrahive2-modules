"""Liedtext eines Songs: Versionen, Grenzen, Konflikt, Zugang, Papierkorb, Verknüpfungen."""
from __future__ import annotations

import json
import os
import threading

import pytest

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
TEXT = "[Verse 1]\nÜber den Dächern 🎵\n\n[Chorus]\n(ooh) Hallo\n"


@pytest.fixture
def song(client, auth_headers) -> str:
    return client.post(f"{P}/songs", json={"title": "Lied"}, headers=auth_headers).json()["id"]


@pytest.fixture
def ordner(ws, song):
    return ws / "tonstudio" / "songs" / song


@pytest.fixture
def lies(client, auth_headers, song):
    return lambda rest="": client.get(f"{P}/songs/{song}/lyrics{rest}", headers=auth_headers)


@pytest.fixture
def schreib(client, auth_headers, song):
    return lambda text, version=0, **mehr: client.put(f"{P}/songs/{song}/lyrics", json={"expected_version": version, "text": text, **mehr}, headers=auth_headers)


def _code(r) -> tuple[int, str]:
    return r.status_code, r.json()["detail"]["code"]


def test_speichern_und_fruehere_versionen(lies, schreib, ordner):
    assert lies().json() == {"version": 0, "text": ""} and lies("/versions").json() == []
    assert schreib("").json()["version"] == 0 and not (ordner / "lyrics.md").exists(), "ohne Text entsteht nichts"
    assert schreib(TEXT).json() == lies().json() == {"version": 1, "text": TEXT}
    assert (ordner / "lyrics.md").read_text("utf-8") == TEXT
    assert schreib(TEXT, 1).json()["version"] == 1, "nichts geändert, keine neue Version"
    assert schreib("Neu", 1).json()["version"] == 2 and schreib("", 2).json() == {"version": 3, "text": ""} == lies().json()
    assert [lies(f"/versions/{n}").json()["text"] for n in (1, 2, 3)] == [TEXT, "Neu", ""]
    liste = lies("/versions").json()
    assert [(v["version"], v["current"]) for v in liste] == [(3, True), (2, False), (1, False)] and liste[0]["updated_at"].endswith("Z")
    for n in (0, -1, 4, 10**30):
        assert _code(lies(f"/versions/{n}")) == (404, "version_not_found")
    assert list(ordner.rglob("*.tmp")) == []


def test_konflikt_ueberschreibt_nichts(lies, schreib):
    schreib(TEXT)
    for veraltet in (0, 2):
        r = schreib("anders", veraltet)
        assert _code(r) == (409, "lyrics_conflict") and r.json()["detail"]["params"]["current"] == 1
    assert lies().json() == {"version": 1, "text": TEXT}
    assert schreib(TEXT, 0).json()["version"] == 1, "derselbe Text ist kein Konflikt"


def test_gleichzeitig_gewinnt_genau_einer(song, lies):
    from backend import lyrics
    ergebnisse: list = []
    start = threading.Barrier(8)

    def speichern(nr: int) -> None:
        start.wait()
        try:
            ergebnisse.append(lyrics.save(PROJECT_ID, song, {"expected_version": 0, "text": f"Text {nr}"}))
        except lyrics.LyricsConflict:
            ergebnisse.append(None)

    faeden = [threading.Thread(target=speichern, args=(i,)) for i in range(8)]
    for f in faeden:
        f.start()
    for f in faeden:
        f.join()
    assert len(ergebnisse) == 8 and [e for e in ergebnisse if e] == [lies().json()]


def test_laenge_wie_im_export(client, auth_headers, song, lies, schreib):
    from backend import export_orders, lyrics
    assert lyrics.MAX_LYRICS == export_orders.MAX_LYRICS
    voll = "🎵" * lyrics.MAX_LYRICS
    assert schreib(voll).json()["version"] == 1 and lies().json()["text"] == voll, "gezählt werden Zeichen, nicht Bytes"
    assert _code(schreib(voll + "x", 1)) == (422, "invalid_lyrics")
    roh = b" " * (lyrics.MAX_BODY_BYTES + 1)
    assert _code(client.put(f"{P}/songs/{song}/lyrics", content=roh, headers=auth_headers)) == (413, "invalid_lyrics")
    assert schreib("a\r\n" * (lyrics.MAX_LYRICS // 2), 1).status_code == 200, "ein Zeilenende zählt als ein Zeichen"


def test_zeilenenden_und_steuerzeichen(schreib):
    assert schreib("\n a\r\nb\rc\x00\x1b\td\u00a0e \n\n").json()["text"] == "\n a\nb\nc\td\u00a0e \n\n"


@pytest.mark.parametrize("roh", [b"", b"{", b"[]", b"null", b"[" * 100_000, b"\xff", b'{"text": "a"}', b'{"expected_version": 0}', b'{"expected_version": "0", "text": "a"}',
                                 b'{"expected_version": true, "text": "a"}', b'{"expected_version": -1, "text": "a"}', b'{"expected_version": 0, "text": null}',
                                 b'{"expected_version": 0, "text": "\\ud800"}', b'{"expected_version": 0, "text": "a", "x": 1}'], ids=range(14))
def test_kaputte_anfrage(client, auth_headers, song, ordner, roh):
    assert _code(client.put(f"{P}/songs/{song}/lyrics", content=roh, headers=auth_headers)) == (422, "invalid_lyrics")
    assert not (ordner / "lyrics.md").exists() and not (ordner / "lyrics").exists()


def test_nur_fuer_projektmitglieder(client, auth_headers, other_headers, song, schreib, lies):
    schreib(TEXT)
    for rest in ("", "/versions", "/versions/1"):
        assert client.get(f"{P}/songs/{song}/lyrics{rest}").status_code == 401
        assert _code(client.get(f"{P}/songs/{song}/lyrics{rest}", headers=other_headers)) == (404, "project_not_found")
    neu = {"expected_version": 1, "text": "fremd"}
    assert client.put(f"{P}/songs/{song}/lyrics", json=neu).status_code == 401
    assert _code(client.put(f"{P}/songs/{song}/lyrics", json=neu, headers=other_headers)) == (404, "project_not_found")
    for falsch in ("a" * 32, "kein-song"):
        assert _code(client.get(f"{P}/songs/{falsch}/lyrics", headers=auth_headers)) == (404, "song_not_found")
        assert _code(client.put(f"{P}/songs/{falsch}/lyrics", json={**neu, "expected_version": 0}, headers=auth_headers)) == (404, "song_not_found")
    assert lies().json() == {"version": 1, "text": TEXT}


def test_papierkorb(client, auth_headers, ws, song, lies, schreib):
    schreib(TEXT)
    client.delete(f"{P}/songs/{song}", headers=auth_headers)
    assert _code(lies()) == _code(schreib("x", 1)) == _code(lies("/versions")) == (404, "song_not_found")
    assert _code(lies("/versions/1")) == (404, "version_not_found")
    assert not (ws / "tonstudio" / "songs" / song).exists(), "Speichern legt den Ordner nicht wieder an"
    client.post(f"{P}/trash/{song}/restore", headers=auth_headers)
    assert lies().json() == {"version": 1, "text": TEXT} and schreib("x", 1).json()["version"] == 2


def test_aussen_geaendert_wird_eine_version(ordner, lies, schreib):
    (ordner / "lyrics.md").write_text("Von Hand", "utf-8")
    assert lies().json() == {"version": 1, "text": "Von Hand"}
    schreib(TEXT, 1)
    (ordner / "lyrics.md").write_bytes(TEXT.replace("\n", "\r\n").encode())
    assert lies().json()["version"] == 2, "andere Zeilenenden sind kein neuer Text"
    (ordner / "lyrics.md").write_text("Noch einmal", "utf-8")
    assert _code(schreib("x", 2)) == (409, "lyrics_conflict")
    assert lies("/versions/2").json()["text"] == TEXT and lies("/versions/3").json()["text"] == "Noch einmal"
    (ordner / "lyrics.md").unlink()
    assert lies().json() == {"version": 3, "text": "Noch einmal"}


def test_absturz_zwischen_den_dateien_verliert_nichts(monkeypatch, song, schreib, lies):
    from backend import lyrics
    schreib(TEXT)
    with monkeypatch.context() as m:
        m.setattr(lyrics, "_add", lambda *_: (_ for _ in ()).throw(OSError("Platte voll")))
        with pytest.raises(OSError):
            lyrics.save(PROJECT_ID, song, {"expected_version": 1, "text": "Neu"})
    assert lies().json() == {"version": 2, "text": "Neu"} and lies("/versions/1").json()["text"] == TEXT
    assert schreib("Neu", 1).json()["version"] == 2, "der zweite Versuch gelingt"


@pytest.mark.parametrize("ziel", ["lyrics.md", "lyrics/1.md", "lyrics"])
def test_verknuepfungen_werden_nicht_verfolgt(ordner, lies, schreib, tmp_path, ziel):
    schreib(TEXT)
    ort = ordner / ziel
    fremd = tmp_path / "fremd"
    ort.rename(fremd)
    ort.symlink_to(fremd)
    vorher = sorted(p.name for p in tmp_path.rglob("*"))
    assert _code(lies()) == _code(schreib("x", 1)) == (422, "lyrics_unreadable")
    if ziel != "lyrics.md":
        assert _code(lies("/versions/1")) == (422, "lyrics_unreadable")
    assert ort.is_symlink() and sorted(p.name for p in tmp_path.rglob("*")) == vorher
    assert (fremd / "1.md" if ziel == "lyrics" else fremd).read_text("utf-8") == TEXT


def test_verknuepfter_song_ordner(ordner, lies, schreib, tmp_path):
    ziel = tmp_path / "song"
    ordner.rename(ziel)
    ordner.symlink_to(ziel)
    try:
        assert _code(lies()) == _code(schreib("x")) == (404, "song_not_found")
        assert not (ziel / "lyrics.md").exists()
    finally:
        ordner.unlink()
        ziel.rename(ordner)


def test_harter_link_aendert_das_original_nicht(ordner, schreib):
    schreib(TEXT)
    os.link(ordner / "lyrics.md", ordner / "kopie.md")
    schreib("Neu", 1)
    assert (ordner / "kopie.md").read_text("utf-8") == TEXT


@pytest.mark.parametrize("inhalt", [b"\xff\xfe", b"x" * 100_001, b"x" * 500_000], ids=["kein-utf8", "zu-lang", "riesig"])
def test_kaputte_datei_bleibt_liegen(ordner, lies, schreib, inhalt):
    (ordner / "lyrics.md").write_bytes(inhalt)
    assert _code(lies()) == _code(schreib("x")) == (422, "lyrics_unreadable")
    assert (ordner / "lyrics.md").read_bytes() == inhalt and not (ordner / "lyrics").exists()


def test_song_speichern_laesst_den_text_in_ruhe(client, auth_headers, song, lies, schreib):
    schreib(TEXT)
    stand = client.get(f"{P}/songs/{song}", headers=auth_headers).json()
    assert client.put(f"{P}/songs/{song}", json={**stand, "title": "Neu", "expected_version": 1}, headers=auth_headers).status_code == 200
    assert lies().json() == {"version": 1, "text": TEXT} and json.dumps(stand["lyrics"]) == '{"ref": null}'
