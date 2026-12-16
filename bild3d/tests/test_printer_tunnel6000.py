"""Datei-Tunnel :6000 gegen das Fake-Gerät: Upload in Stücken mit MD5, Dateiliste, Pinning, falscher Code, Namen."""
from __future__ import annotations

import asyncio

import pytest

from backend.errors import Bild3dError
from backend.printer import tunnel6000


def run(coro):
    return asyncio.run(coro)


def _kw(dev, **over):
    kw = dict(host="127.0.0.1", serial=dev.serial, password=dev.access_code, known_fingerprint=None,
              port=dev.tunnel_port)
    kw.update(over)
    return kw


def test_upload_in_mehreren_stuecken_landet_vollstaendig(bambu_device):
    data = bytes(range(256)) * 20                      # 5120 Byte bei 1 KiB-Stücken -> 5 Stücke
    res, fp = run(tunnel6000.upload(remote_name="probe.gcode.3mf", data=data, **_kw(bambu_device)))
    assert res["result"] == 0 and res["storage"] == "emmc" and res["bytes"] == len(data)
    assert bambu_device.tunnel_server.files["probe.gcode.3mf"] == data
    frags = [r["req"] for r in bambu_device.tunnel_server.requests if r.get("cmdtype") == 5 and "frag_id" in r["req"]]
    assert [f["frag_id"] for f in frags] == [0, 1, 2, 3, 4]
    assert "file_md5" in frags[-1] and all("file_md5" not in f for f in frags[:-1])
    assert len(fp) == 64


def test_dateiliste_enthaelt_upload_und_vorhandene(bambu_device):
    run(tunnel6000.upload(remote_name="neu.gcode.3mf", data=b"abc", **_kw(bambu_device)))
    files, _fp = run(tunnel6000.list_files(**_kw(bambu_device)))
    names = {f["name"] for f in files}
    assert {"neu.gcode.3mf", "Tills_eigenes.gcode.3mf"} <= names
    assert next(f for f in files if f["name"] == "neu.gcode.3mf")["size"] == 3


def test_falscher_code_ist_auth_failed(bambu_device):
    with pytest.raises(Bild3dError) as err:
        run(tunnel6000.list_files(**_kw(bambu_device, password="falsch00")))
    assert err.value.code == "bild3d_printer_auth_failed"


def test_zertifikatswechsel_ist_fehler(bambu_device):
    _files, fp = run(tunnel6000.list_files(**_kw(bambu_device)))
    with pytest.raises(Bild3dError) as err:
        run(tunnel6000.list_files(**_kw(bambu_device, known_fingerprint="0" * 64)))
    assert err.value.code == "bild3d_printer_cert_mismatch"
    files, fp2 = run(tunnel6000.list_files(**_kw(bambu_device, known_fingerprint=fp)))
    assert fp2 == fp and files


def test_drucker_lehnt_ab_ist_upload_failed(bambu_device):
    bambu_device.tunnel_server.fail_upload_result = 5
    with pytest.raises(Bild3dError) as err:
        run(tunnel6000.upload(remote_name="x.3mf", data=b"123", **_kw(bambu_device)))
    assert err.value.code == "bild3d_printer_upload_failed"
    assert "x.3mf" not in bambu_device.tunnel_server.files


@pytest.mark.parametrize("name", ["../x.3mf", "a/b.3mf", "x.stl", "", "x\n.3mf"])
def test_unsichere_namen_werden_vor_dem_verbinden_abgelehnt(name):
    with pytest.raises(Bild3dError) as err:
        run(tunnel6000.upload(host="127.0.0.1", serial="S", password="c", known_fingerprint=None,
                              remote_name=name, data=b"x", port=1))
    assert err.value.code == "bild3d_printer_bad_input"


def test_oeffentliche_adresse_wird_abgelehnt():
    with pytest.raises(Bild3dError) as err:
        run(tunnel6000.list_files(host="8.8.8.8", serial="S", password="c", known_fingerprint=None))
    assert err.value.code == "bild3d_printer_host_not_private"


def test_dateiliste_toleriert_andere_feldnamen():
    assert tunnel6000.files_of({"reply": {"file_list": [{"file_name": "/a/b/c.3mf", "size": 1}, 5]}}) == [
        {"name": "c.3mf", "size": 1, "time": None}]
    assert tunnel6000.files_of({"result": 0}) == []
