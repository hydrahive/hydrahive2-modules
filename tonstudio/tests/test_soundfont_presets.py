"""Klänge einer Klangbank auflisten: Namen, Bank, Programm und Schlagzeug aus dem Block phdr."""
from __future__ import annotations

import struct

import pytest
from conftest import MOD_PREFIX
from test_soundfonts_own import INFO, OTHER, P, SDTA, _bank, _block, _liste, _pdta, _riff


def _eintrag(name: bytes, programm: int, bank: int) -> bytes:
    return name.ljust(20, b"\0") + struct.pack("<HHHIII", programm, bank, 0, 0, 0, 0)


def _datei(*eintraege: bytes, sdta: bytes = SDTA) -> bytes:
    phdr = b"".join((*eintraege, _eintrag(b"EOP", 0, 0)))
    return _riff(INFO, sdta, _pdta(phdr=phdr))


def test_eigene_klangbank(client, auth_headers):
    data = _datei(_eintrag(b"Kit", 8, 128), _eintrag("Flügel".encode(), 0, 0), _eintrag(b"Fl\xf6te\x07<b>", 73, 5),
                  _eintrag(b"Zweiter Regler", 1, 3 << 8 | 2), _eintrag(b"doppelt", 0, 0), _eintrag(b"kaputt", 300, 0))
    sid = _bank(client, auth_headers, data=data)
    assert client.get(f"{P}/soundfonts/{sid}/presets", headers=auth_headers).json() == [
        {"name": "Flügel", "bank": 0, "program": 0, "drums": False},
        {"name": "Flöte<b>", "bank": 5, "program": 73, "drums": False},
        {"name": "Zweiter Regler", "bank": 2 + 3 * 128, "program": 1, "drums": False},
        {"name": "Kit", "bank": 0, "program": 8, "drums": True}]


@pytest.mark.parametrize("pad", [True, False])
def test_ungerade_klangdaten_mit_und_ohne_fuellbyte(client, auth_headers, pad):
    sdta = _liste("sdta", _block("smpl", b"\0" * 7, pad=False), pad=pad)
    sid = _bank(client, auth_headers, data=_datei(_eintrag(b"A", 1, 0), sdta=sdta))
    assert [p["name"] for p in client.get(f"{P}/soundfonts/{sid}/presets", headers=auth_headers).json()] == ["A"]


@pytest.mark.parametrize("data", [_datei(), _datei(_eintrag(b"A", 1, 0))[:60], b""], ids=["nur-ende", "abgeschnitten", "leer"])
def test_datei_ohne_klaenge_ergibt_leere_liste(tmp_path, data):
    """Beim Hochladen kommt so etwas nicht durch, die Datei kann aber später beschädigt werden."""
    from backend import soundfont_presets
    datei = tmp_path / "bank.sf2"
    datei.write_bytes(data)
    assert soundfont_presets.presets(datei) == []


def test_mitgelieferte_klangbank(client, auth_headers):
    found = client.get(f"{MOD_PREFIX}/soundfonts/builtin/presets", headers=auth_headers).json()
    assert {p["program"] for p in found if not p["drums"] and p["bank"] == 0} == set(range(128))
    kits = {p["program"]: p["name"] for p in found if p["drums"]}
    assert len(kits) == 37 and kits[0] == "Standard" and kits[25] == "TR-808" and kits[48] == "Orchestra Kit"


def test_zugriff(client, auth_headers, other_headers):
    sid = _bank(client, auth_headers)
    assert client.get(f"{P}/soundfonts/{sid}/presets", headers=other_headers).status_code == 404
    assert client.get(f"{OTHER}/soundfonts/{sid}/presets", headers=other_headers).status_code == 404
    assert client.get(f"{P}/soundfonts/{'f' * 32}/presets", headers=auth_headers).status_code == 404
    assert client.get(f"{MOD_PREFIX}/soundfonts/fremd/presets", headers=auth_headers).status_code == 404
    assert client.get(f"{P}/soundfonts/{sid}/presets").status_code == 401
    assert client.get(f"{MOD_PREFIX}/soundfonts/builtin/presets").status_code == 401
