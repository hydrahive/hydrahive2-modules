"""Eigene Regeln des Logical-Editors: Form, Grenzen, Konflikt, Zugang, Verknüpfungen."""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path

import pytest

from conftest import MOD_PREFIX, OTHER_PROJECT_ID, PROJECT_ID

URL = f"{MOD_PREFIX}/projects/{PROJECT_ID}/rules"
FAELLE = json.loads((Path(__file__).parent / "logical_rules.json").read_text("utf-8"))


def _regel(nr: int = 1, **mehr) -> dict:
    return {"id": f"{nr:032x}", "name": f"Regel {nr}", **FAELLE["valid"][0], **mehr}


def _put(client, headers, regeln, version: int = 0, **mehr):
    return client.put(URL, json={"expected_version": version, "rules": regeln, **mehr}, headers=headers)


def _code(r) -> tuple[int, str]:
    return r.status_code, r.json()["detail"]["code"]


@pytest.fixture
def datei(ws) -> Path:
    f = ws / "tonstudio" / "rules.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.unlink(missing_ok=True)
    yield f
    f.unlink(missing_ok=True)


def test_speichern_lesen_aendern_loeschen(client, auth_headers, datei):
    assert client.get(URL, headers=auth_headers).json() == {"version": 0, "rules": []}
    assert not datei.exists(), "Lesen legt nichts an"
    regeln = [_regel(i, **r) for i, r in enumerate(FAELLE["valid"])]
    r = _put(client, auth_headers, regeln)
    assert r.status_code == 200 and r.json() == {"version": 1, "rules": regeln}
    assert client.get(URL, headers=auth_headers).json() == r.json() == json.loads(datei.read_text("utf-8"))
    assert _put(client, auth_headers, regeln, 1).json()["version"] == 1, "nichts geändert, kein neuer Stand"
    assert _put(client, auth_headers, [], 1).json() == {"version": 2, "rules": []}
    assert [p.name for p in datei.parent.glob("*.tmp")] == []


@pytest.mark.parametrize("fall", FAELLE["invalid"], ids=lambda f: json.dumps(f)[-60:])
def test_kaputte_regeln(client, auth_headers, datei, fall):
    assert _code(_put(client, auth_headers, [_regel(**fall)])) == (422, "invalid_rules")
    assert not datei.exists()


@pytest.mark.parametrize("mehr", [{"name": " "}, {"name": "x" * 81}, {"name": 5}, {"id": "../x"}, {"id": "a" * 32 + "\n"}, {"code": "x"}])
def test_kaputte_huelle(client, auth_headers, datei, mehr):
    assert _code(_put(client, auth_headers, [_regel(**mehr)])) == (422, "invalid_rules")
    assert not datei.exists()


@pytest.mark.parametrize("roh", [b"", b"{", b"[]", b"null", b"[" * 100_000, b"\xff", b'{"rules": []}', b'{"expected_version": "0", "rules": []}',
                                 b'{"expected_version": 0, "rules": [], "version": 3}', b'{"expected_version": NaN, "rules": []}'])
def test_kaputte_anfrage(client, auth_headers, datei, roh):
    assert _code(client.put(URL, content=roh, headers=auth_headers)) == (422, "invalid_rules")


@pytest.mark.parametrize("stelle", ['"name": "\\ud800"', '"actions": [{"do": "add", "field": "value", "value": NaN}]',
                                    '"actions": [{"do": "add", "field": "value", "value": 1e999}]'])
def test_was_json_loads_durchlaesst(client, auth_headers, datei, stelle):
    regel = json.dumps(_regel())[:-1]
    roh = f'{{"expected_version": 0, "rules": [{regel}, {stelle}}}]}}'
    assert _code(client.put(URL, content=roh.encode(), headers=auth_headers)) == (422, "invalid_rules")
    assert not datei.exists()


def test_anzahl_groesse_doppelte(client, auth_headers, datei):
    assert _put(client, auth_headers, [_regel(i) for i in range(200)]).status_code == 200
    assert _code(_put(client, auth_headers, [_regel(i) for i in range(201)], 1)) == (422, "invalid_rules")
    assert "doppelt" in _put(client, auth_headers, [_regel(), _regel()], 1).json()["detail"]["params"]["message"]
    roh = json.dumps({"expected_version": 1, "rules": [_regel()]}).encode()
    voll = 512 * 1024
    assert client.put(URL, content=roh.ljust(voll), headers=auth_headers).json()["version"] == 2
    assert _code(client.put(URL, content=roh.ljust(voll + 1), headers=auth_headers)) == (413, "invalid_rules")
    assert json.loads(datei.read_text("utf-8")) == {"version": 2, "rules": [_regel()]}


def test_konflikt_ueberschreibt_nichts(client, auth_headers, datei):
    _put(client, auth_headers, [_regel(1)])
    for veraltet in (0, 2):
        r = _put(client, auth_headers, [_regel(2)], veraltet)
        assert _code(r) == (409, "rules_conflict") and r.json()["detail"]["params"]["current"] == 1
    assert client.get(URL, headers=auth_headers).json() == {"version": 1, "rules": [_regel(1)]}


def test_gleichzeitig_gewinnt_genau_einer(ws, datei):
    from backend import rules
    ergebnisse: list = []
    start = threading.Barrier(8)

    def speichern(nr: int) -> None:
        start.wait()
        try:
            ergebnisse.append(rules.save(PROJECT_ID, {"expected_version": 0, "rules": [_regel(nr)]}))
        except rules.RulesConflict:
            ergebnisse.append(None)

    faeden = [threading.Thread(target=speichern, args=(i,)) for i in range(8)]
    for f in faeden:
        f.start()
    for f in faeden:
        f.join()
    gewonnen = [e for e in ergebnisse if e]
    assert len(ergebnisse) == 8 and gewonnen == [json.loads(datei.read_text("utf-8"))]


def test_nur_fuer_projektmitglieder(client, auth_headers, other_headers, datei):
    _put(client, auth_headers, [_regel()])
    assert client.get(URL).status_code == 401 and _put(client, {}, [], 1).status_code == 401
    assert _code(client.get(URL, headers=other_headers)) == (404, "project_not_found")
    assert _code(_put(client, other_headers, [], 1)) == (404, "project_not_found")
    fremd = f"{MOD_PREFIX}/projects/{OTHER_PROJECT_ID}/rules"
    assert client.get(fremd, headers=other_headers).json() == {"version": 0, "rules": []}
    assert client.get(URL, headers=auth_headers).json()["version"] == 1


def test_verknuepfung_statt_datei(client, auth_headers, datei, tmp_path):
    ziel = tmp_path / "fremd.json"
    inhalt = json.dumps({"version": 1, "rules": [_regel()]})
    ziel.write_text(inhalt)
    datei.symlink_to(ziel)
    assert _code(client.get(URL, headers=auth_headers)) == (422, "rules_unreadable")
    for version in (0, 1):
        assert _code(_put(client, auth_headers, [], version)) == (422, "rules_unreadable")
    assert ziel.read_text() == inhalt and datei.is_symlink()


def test_verknuepfung_statt_ordner(client, auth_headers, ws, datei, tmp_path):
    ordner, beiseite = ws / "tonstudio", ws / "beiseite"
    ordner.rename(beiseite)
    try:
        ordner.symlink_to(tmp_path)
        assert _code(client.get(URL, headers=auth_headers)) == (422, "rules_unreadable")
        assert _code(_put(client, auth_headers, [_regel()])) == (422, "rules_unreadable")
        assert list(tmp_path.iterdir()) == []
    finally:
        ordner.unlink()
        beiseite.rename(ordner)


def test_harter_link_aendert_das_original_nicht(client, auth_headers, datei, tmp_path):
    _put(client, auth_headers, [_regel()])
    kopie = datei.with_name("kopie.json")
    os.link(datei, kopie)
    try:
        vorher = kopie.read_bytes()
        assert _put(client, auth_headers, [], 1).json()["version"] == 2
        assert kopie.read_bytes() == vorher
    finally:
        kopie.unlink()


@pytest.mark.parametrize("inhalt", ["", "{", "[]", '{"version": 0, "rules": []}', '{"version": 1, "rules": [{}]}', " " * (1024 * 1024 + 1)])
def test_kaputte_datei_bleibt_liegen(client, auth_headers, datei, inhalt):
    datei.write_text(inhalt)
    assert _code(client.get(URL, headers=auth_headers)) == (422, "rules_unreadable")
    assert _code(_put(client, auth_headers, [_regel()])) == (422, "rules_unreadable")
    assert datei.read_text() == inhalt


def test_grenzen_wie_im_browser():
    from backend import rule_model
    text = (Path(__file__).parents[1] / "frontend" / "edit" / "logicalRule.ts").read_text("utf-8")
    browser = {k: int(v.replace("_", "")) for k, v in re.findall(r"^export const (MAX_\w+) = ([\d_]+)$", text, re.M)}
    assert browser == {k: v for k, v in vars(rule_model).items() if k.startswith("MAX_") and k != "MAX_TICK"}
    assert len(browser) == 6
