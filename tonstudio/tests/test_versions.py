"""Versionen ausdünnen, benennen, zurückholen (SPEC-STUDIO.md §4)."""
from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta, timezone

import pytest

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"


def _songs():
    from backend import songs
    return songs


def _staende(song_dir, anzahl: int, tage: int, v1: tuple[int, ...] = ()) -> None:
    """Stände 1..anzahl gleichmäßig über ``tage`` UTC-Tage verteilt."""
    (song_dir / "versions").mkdir(parents=True, exist_ok=True)
    start = datetime(2026, 12, 1, 8, tzinfo=timezone.utc)
    je_tag = anzahl // tage
    for n in range(1, anzahl + 1):
        wann = start + timedelta(days=(n - 1) // je_tag, minutes=(n - 1) % je_tag)
        (song_dir / "versions" / f"{n}.json").write_text(json.dumps({
            "format": "hydrahive.song", "format_version": 1 if n in v1 else 2, "id": "a" * 32, "version": n,
            "created_at": "2026-12-01T00:00:00Z", "updated_at": wann.strftime("%Y-%m-%dT%H:%M:%SZ"), "title": "x"}))


def _nummern(song_dir) -> list[int]:
    return sorted(int(p.stem) for p in (song_dir / "versions").glob("*.json") if p.stem.isdigit())


# ── Ausdünnen ──────────────────────────────────────────────────────────────────

def test_120_staende_ueber_5_tage(tmp_path):
    from backend.versions import prune
    _staende(tmp_path, 120, 5)                     # Tag 1: 1–24, Tag 2: 25–48, Tag 3: 49–72, Tag 4: 73–96 …
    prune(tmp_path)
    assert _nummern(tmp_path) == [24, 48, *range(71, 121)]
    prune(tmp_path)
    assert _nummern(tmp_path) == [24, 48, *range(71, 121)], "zweimal ausdünnen ändert nichts mehr"


def test_genau_50_staende_bleiben_alle(tmp_path):
    from backend.versions import prune
    _staende(tmp_path, 50, 1)
    prune(tmp_path)
    assert _nummern(tmp_path) == list(range(1, 51))


def test_benannter_und_v1_stand_ueberleben(tmp_path):
    from backend.versions import prune, set_label
    _staende(tmp_path, 120, 5, v1=(1, 2, 30))
    set_label(tmp_path, 10, "Vor dem Umbau")
    prune(tmp_path)
    assert _nummern(tmp_path) == [1, 2, 10, 24, 30, 48, *range(71, 121)]
    set_label(tmp_path, 10, "")
    prune(tmp_path)
    assert 10 not in _nummern(tmp_path), "Name entfernt → normale Regel"


def test_unlesbare_staende_und_kaputte_namensliste_loeschen_nichts(tmp_path):
    from backend.versions import prune
    _staende(tmp_path, 60, 1)
    (tmp_path / "versions" / "3.json").write_text("{kaputt")
    prune(tmp_path)
    assert _nummern(tmp_path) == [3, *range(11, 61)]
    _staende(tmp_path, 60, 1)
    (tmp_path / "versions" / "labels.json").write_text("{kaputt")
    prune(tmp_path)
    assert _nummern(tmp_path) == list(range(1, 61)), "ohne lesbare Namen wird nichts gelöscht"


def test_speichern_duennt_aus_und_behaelt_benannten_stand(ws):
    S = _songs()
    s = S.create(PROJECT_ID, {"title": "a", "bpm": 100})
    d = ws / "tonstudio" / "songs" / s["id"]
    S.label_version(PROJECT_ID, s["id"], 1, "Anfang")          # der aktuelle Stand lässt sich schon benennen
    for i in range(60):
        s = S.save(PROJECT_ID, s["id"], {**s, "title": f"t{i}"}, expected_version=s["version"])
    assert s["version"] == 61
    # heute ist nur ein Tag (über Mitternacht zwei): benannter Stand 1 plus die letzten 50
    assert {1, *range(11, 61)} <= set(_nummern(d)) and len(_nummern(d)) <= 52


def test_fehler_beim_ausduennen_verhindert_das_speichern_nicht(monkeypatch):
    from backend import versions
    S = _songs()
    s = S.create(PROJECT_ID, {"title": "a"})

    def kaputt(*a):
        raise OSError("Platte klemmt")
    monkeypatch.setattr(versions, "_doomed", kaputt)
    assert S.save(PROJECT_ID, s["id"], {**s, "title": "b"}, expected_version=1)["version"] == 2


def test_song_datei_ohne_einrueckung(ws):
    S = _songs()
    s = S.create(PROJECT_ID, {"title": "Grüße"})
    S.save(PROJECT_ID, s["id"], {**s, "title": "b"}, expected_version=1)
    d = ws / "tonstudio" / "songs" / s["id"]
    for f in (d / "song.json", d / "versions" / "1.json"):
        assert "\n" not in f.read_text("utf-8")
    assert "Grüße" in (d / "versions" / "1.json").read_text("utf-8")


def test_gleichzeitiges_speichern_verliert_nichts():
    """Zwei Fenster mit derselben Ausgangsversion: genau eines gewinnt, die anderen bekommen den Konflikt."""
    S = _songs()
    s = S.create(PROJECT_ID, {"title": "a"})
    start, ergebnis = threading.Barrier(8), []

    def speichern(i):
        start.wait()
        try:
            ergebnis.append(S.save(PROJECT_ID, s["id"], {**s, "title": f"t{i}"}, expected_version=1)["title"])
        except S.VersionConflict:
            ergebnis.append(None)
    threads = [threading.Thread(target=speichern, args=(i,)) for i in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    gewinner = [e for e in ergebnis if e]
    assert len(ergebnis) == 8 and len(gewinner) == 1
    assert S.get(PROJECT_ID, s["id"])["title"] == gewinner[0]


# ── Routen ─────────────────────────────────────────────────────────────────────

@pytest.fixture
def song(client, auth_headers):
    """Song in Version 3 mit den Titeln a → b → c."""
    s = client.post(f"{P}/songs", json={"title": "a", "patterns": {"p": {"length": 480, "notes": [[0, 1, 60, 90]]}}},
                    headers=auth_headers).json()
    for title in ("b", "c"):
        s = client.put(f"{P}/songs/{s['id']}", headers=auth_headers,
                       json={**s, "title": title, "patterns": {}, "expected_version": s["version"]}).json()
    return s


def test_versionen_auflisten_und_benennen(client, auth_headers, song):
    url = f"{P}/songs/{song['id']}/versions"
    liste = client.get(url, headers=auth_headers).json()
    assert [(v["version"], v["current"], v["label"]) for v in liste] == [(3, True, ""), (2, False, ""), (1, False, "")]
    assert liste[0]["updated_at"] == song["updated_at"] and liste[0]["format_version"] == 2
    assert client.post(f"{url}/1/label", json={"name": "  Roh  "}, headers=auth_headers).status_code == 200
    assert client.post(f"{url}/3/label", json={"name": "Fertig"}, headers=auth_headers).status_code == 200
    assert [v["label"] for v in client.get(url, headers=auth_headers).json()] == ["Fertig", "", "Roh"]
    client.post(f"{url}/1/label", json={"name": ""}, headers=auth_headers)
    assert [v["label"] for v in client.get(url, headers=auth_headers).json()] == ["Fertig", "", ""]
    assert client.post(f"{url}/1/label", json={"name": "x" * 121}, headers=auth_headers).status_code == 422


def test_zurueckholen_erzeugt_eine_neue_version(client, auth_headers, song):
    url = f"{P}/songs/{song['id']}/versions"
    r = client.post(f"{url}/1/restore", json={"expected_version": 3}, headers=auth_headers)
    assert r.status_code == 200
    s = r.json()
    assert (s["version"], s["title"], s["patterns"]["p"]["notes"]) == (4, "a", [[0, 1, 60, 90]])
    assert client.get(f"{P}/songs/{song['id']}", headers=auth_headers).json() == s
    assert [v["version"] for v in client.get(url, headers=auth_headers).json()] == [4, 3, 2, 1], "nichts geht verloren"


def test_zurueckholen_mit_veralteter_version_ist_409(client, auth_headers, song):
    url = f"{P}/songs/{song['id']}"
    r = client.post(f"{url}/versions/1/restore", json={"expected_version": 2}, headers=auth_headers)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "version_conflict"
    assert r.json()["detail"]["params"]["current"] == 3
    assert client.get(url, headers=auth_headers).json()["title"] == "c"
    assert client.post(f"{url}/versions/1/restore", json={}, headers=auth_headers).status_code == 422


def test_v1_stand_zurueckholen(client, auth_headers, song, ws):
    f = ws / "tonstudio" / "songs" / song["id"] / "versions" / "1.json"
    f.write_text(json.dumps({"format": "hydrahive.song", "format_version": 1, "id": song["id"], "version": 1,
                             "title": "alt", "bpm": None, "time_signature": "4/4", "tracks": [], "sections": [
                                 {"id": "s", "name": "", "kind": "intro", "t_start": 1.0, "t_end": 2.0}]}))
    r = client.post(f"{P}/songs/{song['id']}/versions/1/restore", json={"expected_version": 3}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["title"] == "alt" and r.json()["format_version"] == 2
    assert r.json()["sections"][0]["tick_start"] == 960
    assert json.loads(f.read_text())["format_version"] == 1


@pytest.mark.parametrize("spur, code", [
    ({"kind": "audio", "clips": [{"id": "c", "source_rel": "../../x.wav", "src_end": 1}]}, "source_outside_project"),
    ({"kind": "audio", "slots": {"A": {"source_rel": "../../x.wav", "bars": 1}}}, "source_outside_project"),
    ({"kind": "audio", "slots": {"A": {"source_rel": "tonstudio/geheim.txt", "bars": 1}}}, "source_not_audio"),
    ({"kind": "midi", "pads": {"36": {"source_rel": "/etc/x.wav"}}}, "source_outside_project"),
])
def test_zurueckholen_prueft_die_quellen(client, auth_headers, song, ws, spur, code):
    """Ein von Hand geänderter Stand bringt keinen Verweis in den Song, den Speichern ablehnen würde."""
    f = ws / "tonstudio" / "songs" / song["id"] / "versions" / "1.json"
    f.write_text(json.dumps(json.loads(f.read_text()) | {"tracks": [{"id": "t", "name": "", **spur}]}))
    r = client.post(f"{P}/songs/{song['id']}/versions/1/restore", json={"expected_version": 3}, headers=auth_headers)
    assert r.status_code == 400 and r.json()["detail"]["code"] == code, r.text
    assert client.get(f"{P}/songs/{song['id']}", headers=auth_headers).json()["version"] == 3


def test_unbekannte_version_oder_song_ist_404(client, auth_headers, song):
    url = f"{P}/songs/{song['id']}/versions"
    for n in ("99", "0", "-1"):
        r = client.post(f"{url}/{n}/restore", json={"expected_version": 3}, headers=auth_headers)
        assert r.status_code == 404 and r.json()["detail"]["code"] == "version_not_found"
        assert client.post(f"{url}/{n}/label", json={"name": "x"}, headers=auth_headers).status_code == 404
    weg = f"{P}/songs/{'0' * 32}/versions"
    assert client.get(weg, headers=auth_headers).json()["detail"]["code"] == "song_not_found"
    assert client.post(f"{weg}/1/label", json={"name": "x"}, headers=auth_headers).status_code == 404
    assert client.post(f"{weg}/1/restore", json={"expected_version": 1}, headers=auth_headers).status_code == 404


def test_fremdes_projekt_ist_404_ohne_login_401(client, auth_headers, other_headers, song):
    url = f"{P}/songs/{song['id']}/versions"
    fremd = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/songs/{song['id']}/versions"
    for basis, kopf, status in ((url, other_headers, 404), (fremd, auth_headers, 404), (url, {}, 401)):
        assert client.get(basis, headers=kopf).status_code == status
        assert client.post(f"{basis}/1/label", json={"name": "x"}, headers=kopf).status_code == status
        assert client.post(f"{basis}/1/restore", json={"expected_version": 3}, headers=kopf).status_code == status


def test_jeder_fehlercode_der_routen_hat_einen_text():
    import re
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    codes = {c for f in (root / "backend").glob("*.py") for c in re.findall(r'(?:coded|ExportError)\([^)]*?"([a-z_]+)"', f.read_text())}
    texte = (root / "frontend" / "errors.ts").read_text()
    assert {"version_not_found", "exports_full", "parts_missing"} <= codes
    # project_not_found übersetzt der Kern
    assert [c for c in sorted(codes - {"project_not_found"}) if texte.count(f"  {c}:") != 2] == []
