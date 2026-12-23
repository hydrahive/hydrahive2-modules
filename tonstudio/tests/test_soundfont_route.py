"""Klangbank-Route: nur mit Anmeldung, liefert genau die mitgelieferte Datei."""
from __future__ import annotations

import hashlib

from conftest import MOD_PREFIX

URL = f"{MOD_PREFIX}/soundfonts/builtin"


def test_ohne_anmeldung_401(client):
    assert client.get(URL).status_code == 401
    assert client.get(f"{URL}?token=x").status_code == 401


def test_liefert_die_klangbank(client, auth_headers):
    r = client.get(URL, headers=auth_headers)
    assert r.status_code == 200
    assert r.content[:4] == b"RIFF" and r.content[8:12] == b"sfbk"
    assert hashlib.sha256(r.content).hexdigest() == "8a3141fa94f096648795266261b277bfaedb1f9427ca3fc3549badff179639d1"
    assert r.headers["content-type"] == "application/octet-stream"
    assert "private" in r.headers["cache-control"]


def test_unbekannte_klangbank_404(client, auth_headers):
    r = client.get(f"{MOD_PREFIX}/soundfonts/gibtsnicht", headers=auth_headers)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "soundfont_not_found"
    assert client.get(f"{MOD_PREFIX}/soundfonts/..%2Froutes.py", headers=auth_headers).status_code == 404
