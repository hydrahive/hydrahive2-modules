"""Fassungen nachbearbeiten (H3): Was darf noch einmal hinaus, was steht danach da? Der Anbieter wird nie echt aufgerufen."""
from __future__ import annotations

import json
import subprocess

import pytest
from test_exports import kleine_stuecke  # noqa: F401 - Fixture
from test_produce import P, SONG, _fertig, _order, _template, anbieter  # noqa: F401 - Fixture
from test_recordings import aufnahme

from conftest import MOD_PREFIX, OTHER_PROJECT_ID


@pytest.fixture
def fassung(client, auth_headers, anbieter):  # noqa: F811
    """Instrumentale Fassung aus einem Auftrag"""
    rel = _template(client, auth_headers).json()["source_rel"]
    _order(client, auth_headers, rel, job="a" * 32, vocals=False, from_s=2.5, template_gain_db=6.0)
    [job] = _fertig(client, auth_headers)
    anbieter["calls"].clear()
    return job


def _edit(client, headers, source_rel, kind="remove", job="b" * 32, **more):
    return _order(client, headers, "egal.mp3", job=job, **{"name": "Neu", "prompt": "Remove the drums", "vocals": False, "edit": {"source_rel": source_rel, "kind": kind}, **more})


def _meta(ws, rel) -> dict:
    return json.loads((ws / rel).with_suffix(".json").read_text("utf-8"))


def _clip(ws, sekunden: float, name: str = "c" * 32, ext: str = "mp3", **meta) -> str:
    f = ws / "tonstudio" / "clips" / f"{name}.{ext}"
    f.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=r=8000", "-t", str(sekunden), str(f)], check=True)
    f.with_suffix(".json").write_text(json.dumps({"origin": "generated", "template_rel": "tonstudio/clips/x.mp3", "song_id": SONG, "vocals": False, **meta}))
    return f"tonstudio/clips/{f.name}"


def _abgelehnt(r, anbieter, code: str = "clip_not_found") -> None:  # noqa: F811
    assert (r.status_code, r.json()["detail"]["code"]) == (404 if code == "clip_not_found" else 422, code) and anbieter["calls"] == []


@pytest.mark.parametrize("kind", ["remove", "add", "swap", "isolate", "section", "extend"])
def test_neue_fassung_nennt_ihre_herkunft_die_alte_bleibt(client, auth_headers, ws, anbieter, fassung, kind):  # noqa: F811
    quelle = fassung["result"]["source_rel"]
    davor = (ws / quelle).read_bytes(), _meta(ws, quelle)
    assert _edit(client, auth_headers, quelle, kind, template_rel="tonstudio/recordings/x.flac", from_s=99, template_gain_db=1, lyrics_version=4).status_code == 200
    job = _fertig(client, auth_headers)[0]
    edit = {"source_rel": quelle, "kind": kind, "source_name": "Rock"}
    assert job["state"] == "done" and anbieter["calls"] == [("google/lyria-4", "Remove the drums", davor[0])]
    neu = _meta(ws, job["result"]["source_rel"])
    for wo in (job, neu):
        assert wo["edit"] == edit and wo["vocals"] is False and wo["template_rel"] == fassung["template_rel"], "Angaben kommen aus der Ausgangsfassung"
        assert (wo["from_s"], wo["template_gain_db"], wo["lyrics_version"]) == (2.5, 6.0, None)
    assert job["result"]["source_rel"] != quelle and (davor == ((ws / quelle).read_bytes(), _meta(ws, quelle)))


def test_kette_und_dieselbe_kennung(client, auth_headers, anbieter, fassung):  # noqa: F811
    anbieter["warten"] = 0.1
    assert [_edit(client, auth_headers, fassung["result"]["source_rel"]).status_code for _ in range(3)] == [200] * 3
    zweite = _fertig(client, auth_headers)[0]
    _edit(client, auth_headers, fassung["result"]["source_rel"], "add")
    assert len(anbieter["calls"]) == 1, "dieselbe Kennung kostet nur einmal"
    assert _edit(client, auth_headers, zweite["result"]["source_rel"], "extend", job="c" * 32).status_code == 200
    assert _fertig(client, auth_headers)[0]["edit"] == {"source_rel": zweite["result"]["source_rel"], "kind": "extend", "source_name": "Neu"}


@pytest.mark.parametrize("vocals,code", [(True, "edit_vocals"), (None, "edit_vocals_unknown"), ("nein", "edit_vocals_unknown"), (0, "edit_vocals_unknown")])
def test_gesang_oder_unbekannt(client, auth_headers, ws, anbieter, fassung, vocals, code):  # noqa: F811
    rel = fassung["result"]["source_rel"]
    f = (ws / rel).with_suffix(".json")
    f.write_text(json.dumps({**_meta(ws, rel), "vocals": vocals}))
    _abgelehnt(_edit(client, auth_headers, rel), anbieter, code)
    f.write_text(json.dumps({k: v for k, v in _meta(ws, rel).items() if k != "vocals"}))
    _abgelehnt(_edit(client, auth_headers, rel), anbieter, "edit_vocals_unknown")


@pytest.mark.parametrize("mehr,vocals", [({}, None), ({"vocals": True}, True), ({"vocals": False}, False)])
def test_auftrag_und_begleitdatei_halten_gesang_fest(client, auth_headers, ws, anbieter, mehr, vocals):  # noqa: F811
    _order(client, auth_headers, _template(client, auth_headers).json()["source_rel"], **mehr)
    [job] = _fertig(client, auth_headers)
    meta = _meta(ws, job["result"]["source_rel"])
    assert job["vocals"] is meta["vocals"] is vocals and job["edit"] is meta["edit"] is None


@pytest.mark.parametrize("meta", [{"origin": "template"}, {"origin": "upload"}, {"origin": "recording"}, {"template_rel": None}, {"song_id": "b" * 32}, {"song_id": None},
                                  {"template_rel": "tonstudio/recordings/a.flac"}, {"template_rel": "tonstudio/clips/../recordings/a.flac"}], ids=str)
def test_nur_fassungen_dieses_songs(client, auth_headers, ws, anbieter, meta):  # noqa: F811
    _abgelehnt(_edit(client, auth_headers, _clip(ws, 4, **meta)), anbieter)


@pytest.mark.parametrize("sekunden", [1, 312])
def test_laenge(client, auth_headers, ws, anbieter, sekunden):  # noqa: F811
    """Gemessen wird die Datei. Was ihre Begleitdatei behauptet, zählt nicht."""
    _abgelehnt(_edit(client, auth_headers, _clip(ws, sekunden, duration=20)), anbieter, "edit_length")


def test_andere_orte_und_kaputtes(client, auth_headers, other_headers, ws, anbieter, fassung):  # noqa: F811
    gut = fassung["result"]["source_rel"]
    (ws / "a.mp3").write_bytes((ws / gut).read_bytes())
    (ws / "a.json").write_text(json.dumps(_meta(ws, gut)))
    for rel in ("a.mp3", "/etc/passwd", "../a.mp3", "tonstudio/clips", "tonstudio/clips/fehlt.mp3", gut.replace(".mp3", ".json"), _clip(ws, 4, ext="wav"), "a\x00.mp3"):
        _abgelehnt(_edit(client, auth_headers, rel), anbieter)
    for text in ("", "[]", "null", "{"):
        (ws / gut).with_suffix(".json").write_text(text)
        _abgelehnt(_edit(client, auth_headers, gut), anbieter)
    assert _edit(client, {}, gut).status_code == 401
    assert _edit(client, other_headers, gut).status_code == 404 and anbieter["calls"] == []
    fremd = {"job_id": "d" * 32, "model": "google/lyria-4", "prompt": "x", "template_rel": "x", "song_id": SONG, "edit": {"source_rel": gut, "kind": "add"}}
    assert client.post(f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/produce", json=fremd, headers=other_headers).status_code == 404


@pytest.mark.parametrize("edit", [{"kind": "remix"}, {"kind": None}, {"source_rel": ""}, {"source_rel": "x" * 501}], ids=str)
def test_unsinniger_auftrag(client, auth_headers, anbieter, fassung, edit):  # noqa: F811
    r = _edit(client, auth_headers, "x", edit={"source_rel": fassung["result"]["source_rel"], "kind": "add", **edit})
    assert r.status_code == 422 and anbieter["calls"] == []


@pytest.mark.parametrize("weg", ["pfad", "umweg", "datei verknuepft", "clips verknuepft"])
def test_aufnahme_geht_nie_hinaus(client, auth_headers, ws, tmp_path, anbieter, weg):  # noqa: F811
    """Auch nicht mit einer Begleitdatei, die eine instrumentale Fassung behauptet."""
    echt = ws / aufnahme(client, auth_headers)["source_rel"]
    rel = f"tonstudio/recordings/{echt.stem}.mp3"
    (ws / rel).write_bytes(echt.read_bytes())
    behauptet = json.dumps({"origin": "generated", "template_rel": "tonstudio/clips/x.mp3", "song_id": SONG, "vocals": False})
    (ws / rel).with_suffix(".json").write_text(behauptet)
    clips = ws / "tonstudio" / "clips"
    clips.mkdir(exist_ok=True)
    falsch = {"pfad": rel, "umweg": rel.replace("recordings", "clips/../recordings")}.get(weg, rel.replace("recordings", "clips"))
    link = None
    if weg == "datei verknuepft":
        link = ws / falsch
        link.symlink_to(ws / rel)
        link.with_suffix(".json").write_text(behauptet)
    elif weg == "clips verknuepft":
        clips.rename(tmp_path / "clips")
        link = clips
        link.symlink_to(ws / "tonstudio" / "recordings")
    try:
        _abgelehnt(_edit(client, auth_headers, falsch), anbieter)
    finally:
        if link:
            link.unlink()


@pytest.mark.parametrize("wert", ["NaN", "Infinity", "-Infinity", "1e999", "1" + "0" * 400])
def test_unbrauchbare_zahlen_der_begleitdatei_wandern_nicht_weiter(client, auth_headers, ws, anbieter, fassung, wert):  # noqa: F811
    rel = fassung["result"]["source_rel"]
    f = (ws / rel).with_suffix(".json")
    meta = {k: v for k, v in _meta(ws, rel).items() if k not in ("from_s", "template_gain_db")}
    f.write_text(f'{json.dumps(meta)[:-1]}, "from_s": {wert}, "template_gain_db": {wert}}}')
    assert _edit(client, auth_headers, rel).status_code == 200
    job = _fertig(client, auth_headers)[0]
    neu = (ws / job["result"]["source_rel"]).with_suffix(".json").read_text("utf-8")
    assert "NaN" not in neu and "Infinity" not in neu
    assert (json.loads(neu)["from_s"], json.loads(neu)["template_gain_db"]) == (0.0, None)


@pytest.mark.parametrize("drin", [True, False])
def test_verknuepfung_waehrend_des_messens_sendet_nichts(client, auth_headers, ws, tmp_path, monkeypatch, anbieter, fassung, drin):  # noqa: F811
    from backend import produce_edit
    clip = ws / fassung["result"]["source_rel"]
    ziel = (ws if drin else tmp_path) / "geheim.mp3"
    ziel.write_bytes(clip.read_bytes())
    echt = produce_edit.probe_audio

    async def tauschen(path):
        info = await echt(path)
        clip.unlink()
        clip.symlink_to(ziel)
        return info

    monkeypatch.setattr(produce_edit, "probe_audio", tauschen)
    r = _edit(client, auth_headers, fassung["result"]["source_rel"])
    assert r.status_code == 200, "kein unbehandelter Fehler"
    job = _fertig(client, auth_headers)[0]
    assert (job["state"], job["code"]) == ("error", "failed") and anbieter["calls"] == []
