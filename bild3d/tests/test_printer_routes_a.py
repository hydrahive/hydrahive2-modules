"""Routen der D-Etappe A: Upload über den Datei-Tunnel :6000 (D1), Vor-Druck-Prüfung (D2), Druckstart nur mit
`confirm` UND grüner Prüfung (D3-Vorbereitung), Steuerung (D4). Fixtures aus `test_printer_routes.py`."""
from __future__ import annotations

import pytest

import test_printer_routes as base
from test_printer_routes import create_printer, url

# Fixtures der Basis-Datei hier sichtbar machen, ohne die Namen neu zu binden (Ruff F811).
globals().update({n: getattr(base, n) for n in ("_catalog", "_mounted", "_own_printer_rows", "client", "world")})


@pytest.fixture
def upload_world(client, world, bambu_device, monkeypatch, tmp_path):
    from backend.printer import routes as printer_routes

    printer = create_printer(client, world["h"], host="127.0.0.1", serial=bambu_device.serial,
                             access_code=bambu_device.access_code)
    monkeypatch.setattr(printer_routes, "_workspace", lambda who, project_id: tmp_path.resolve())
    real = printer_routes.tunnel6000.upload

    async def to_fake(**kw):
        return await real(port=bambu_device.tunnel_port, **kw)

    monkeypatch.setattr(printer_routes.tunnel6000, "upload", to_fake)
    return printer, tmp_path


def test_upload_nutzt_standardmaessig_den_tunnel(client, world, bambu_device, upload_world):
    printer, workspace = upload_world
    (workspace / "teil.gcode.3mf").write_bytes(b"PK" + b"x" * 3000)
    r = client.post(url(f"{printer['id']}/upload"), json={"project_id": "p", "path": "teil.gcode.3mf"},
                    headers=world["h"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["transport"] == "tunnel" and body["storage"] == "emmc" and body["result"] == 0
    assert bambu_device.tunnel_server.files["teil.gcode.3mf"].startswith(b"PK")


def test_upload_unbekannter_transport_ist_400(client, world, upload_world):
    printer, workspace = upload_world
    (workspace / "teil.3mf").write_bytes(b"x")
    r = client.post(url(f"{printer['id']}/upload"), json={"project_id": "p", "path": "teil.3mf",
                                                          "transport": "smb"}, headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_bad_input"
