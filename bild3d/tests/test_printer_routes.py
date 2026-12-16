"""REST der Drucker-Verwaltung (`backend/printer/routes.py`): Besitz (anlegen/ändern/löschen nur eigene,
fremder Nutzer 404), Freigabe (ohne `module.bild3d` 403), Host-Prüfung (nur privates Netz), Druckstart
(ohne `confirm=true` abgelehnt, mit confirm gegen das Fake-Gerät ok) und: der Zugangscode taucht in KEINER
Antwort auf, egal welche Route."""
from __future__ import annotations

import json
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from hydrahive.access import capabilities
from hydrahive.api.middleware import users
from hydrahive.modules.manifest import ModuleManifest

MODULE_DIR = Path(__file__).resolve().parents[1]
PREFIX = "/api/modules/bild3d"
SECRET_CODE = "geheim-zugang-9999"


@pytest.fixture(scope="module", autouse=True)
def _mounted():
    from hydrahive.api import main
    from backend.printer.routes import router

    main.app.include_router(router, prefix=PREFIX)
    yield


@pytest.fixture(autouse=True)
def _catalog(monkeypatch):
    catalog = capabilities.Catalog.with_core()
    catalog.register_module(ModuleManifest.load(MODULE_DIR / "manifest.json"))
    monkeypatch.setattr(capabilities, "CATALOG", catalog)


@pytest.fixture(autouse=True)
def _own_printer_rows():
    """Löscht nach jedem Test nur die Drucker-Zeilen, die er selbst angelegt hat (wie `_own_rows` in conftest.py,
    aber für die Drucker-Tabelle -- die läuft hier in eigenen Tests, nicht in der Session-Fixture)."""
    from hydrahive.db.connection import db

    with db() as conn:
        mark = int(conn.execute("SELECT COALESCE(MAX(rowid), 0) FROM module_bild3d_printers").fetchone()[0])
    yield
    with db() as conn:
        conn.execute("DELETE FROM module_bild3d_printers WHERE rowid > ?", (mark,))


@pytest.fixture
def client(_db):
    @asynccontextmanager
    async def minimal_lifespan(app: FastAPI):
        from hydrahive.settings import settings
        settings.ensure_dirs()
        yield

    from hydrahive.api import main

    original = main.app.router.lifespan_context
    main.app.router.lifespan_context = minimal_lifespan
    with TestClient(main.app) as c:
        yield c
    main.app.router.lifespan_context = original


def _user(role: str) -> dict:
    name = f"b3dp-{role}-{uuid.uuid4().hex[:8]}"
    users.create(name, "testpass123", role)
    return {"name": name, "id": users.get_by_username(name)["user_id"]}


def _login(client, user: dict) -> dict:
    r = client.post("/api/auth/login", json={"username": user["name"], "password": "testpass123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def world(client):
    admin, admin2, normal = _user("admin"), _user("admin"), _user("user")
    return {"admin": admin, "admin2": admin2, "normal": normal,
            "h": _login(client, admin), "h2": _login(client, admin2), "hn": _login(client, normal)}


def url(tail: str = "") -> str:
    base = f"{PREFIX}/printers"
    return f"{base}/{tail}".rstrip("/") if tail else base


def create_printer(client, headers, *, host="192.168.1.50", name="H3C", serial="BAMBUSN0001", **extra) -> dict:
    body = {"name": name, "host": host, "serial": serial, "model": "H3C", **extra}
    r = client.post(url(), json=body, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _all_response_texts(resp) -> str:
    """Flache Textsuppe der ganzen Antwort -- fürs Suchen nach dem Code in KEINER Antwort."""
    try:
        return json.dumps(resp.json())
    except ValueError:
        return resp.text


# ---------- Zugriff / Freigabe ----------

def test_ohne_login_401(client, world):
    assert client.get(url()).status_code == 401


def test_ohne_freigabe_403(client, world):
    r = client.get(url(), headers=world["hn"])
    assert r.status_code == 403 and r.json()["detail"]["code"] == "capability_denied"


def test_admin_darf_liste_lesen(client, world):
    assert client.get(url(), headers=world["h"]).status_code == 200


# ---------- Anlegen/Ändern/Löschen nur eigene ----------

def test_anlegen_und_lesen_eigener_drucker(client, world):
    created = create_printer(client, world["h"])
    assert created["name"] == "H3C" and created["host"] == "192.168.1.50"
    listed = client.get(url(), headers=world["h"]).json()
    assert [p["id"] for p in listed] == [created["id"]]


def test_fremder_drucker_ist_404_beim_lesen_aendern_loeschen(client, world):
    printer = create_printer(client, world["h"])
    pid = printer["id"]
    assert client.get(url(f"{pid}/status"), headers=world["h2"]).status_code == 404
    r = client.patch(url(pid), json={"name": "anders"}, headers=world["h2"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "bild3d_printer_not_found"
    r = client.delete(url(pid), headers=world["h2"])
    assert r.status_code == 404
    # unberührt für den Besitzer:
    assert client.get(url(f"{pid}/status"), headers=world["h"]).json()["name"] == "H3C"


def test_aendern_des_eigenen_druckers(client, world):
    printer = create_printer(client, world["h"])
    r = client.patch(url(printer["id"]), json={"name": "neuer-name"}, headers=world["h"])
    assert r.status_code == 200 and r.json()["name"] == "neuer-name"


def test_loeschen_des_eigenen_druckers(client, world):
    printer = create_printer(client, world["h"])
    r = client.delete(url(printer["id"]), headers=world["h"])
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert client.get(url(), headers=world["h"]).json() == []


def test_unbekannte_id_ist_404(client, world):
    assert client.get(url(f"{uuid.uuid4()}/status"), headers=world["h"]).status_code == 404


# ---------- Host-Prüfung (nur privates Netz) ----------

def test_anlegen_mit_oeffentlichem_host_wird_abgelehnt(client, world):
    r = client.post(url(), json={"name": "x", "host": "8.8.8.8", "serial": "BAMBUSN0002"}, headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_host_not_private"
    assert client.get(url(), headers=world["h"]).json() == []                   # nichts angelegt


def test_aendern_auf_oeffentlichen_host_wird_abgelehnt(client, world):
    printer = create_printer(client, world["h"])
    r = client.patch(url(printer["id"]), json={"host": "1.1.1.1"}, headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_host_not_private"
    assert client.get(url(f"{printer['id']}/status"), headers=world["h"]).json()["host"] == "192.168.1.50"


# ---------- Druckstart: confirm=true Pflicht ----------

def test_druckstart_ohne_confirm_wird_abgelehnt(client, world):
    printer = create_printer(client, world["h"], access_code=SECRET_CODE)
    r = client.post(url(f"{printer['id']}/print"),
                     json={"remote_file": "modell.3mf", "plate_gcode": "Metadata/plate_1.gcode"},
                     headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_confirm_required"


def test_druckstart_mit_confirm_aber_ohne_datei_oder_platte_wird_abgelehnt(client, world):
    printer = create_printer(client, world["h"], access_code=SECRET_CODE)
    r = client.post(url(f"{printer['id']}/print"), json={"confirm": True}, headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_confirm_required"


def test_druckstart_mit_confirm_gegen_fake_geraet_ist_ok(client, world, bambu_device, monkeypatch):
    from backend.printer import routes as printer_routes

    printer = create_printer(client, world["h"], host="127.0.0.1", serial=bambu_device.serial,
                              access_code=bambu_device.access_code)

    original_start_print = printer_routes.client.start_print       # vor dem Patchen sichern, sonst Rekursion

    async def start_print_on_fake(*, host, serial, password, known_fingerprint, remote_file, plate_gcode,
                                   use_ams=False):
        return await original_start_print(host=host, serial=serial, password=password,
                                           known_fingerprint=known_fingerprint, remote_file=remote_file,
                                           plate_gcode=plate_gcode, use_ams=use_ams,
                                           mqtt_port=bambu_device.mqtt_port)

    monkeypatch.setattr(printer_routes.client, "start_print", start_print_on_fake)
    r = client.post(url(f"{printer['id']}/print"),
                     json={"confirm": True, "remote_file": "modell.3mf", "plate_gcode": "Metadata/plate_1.gcode"},
                     headers=world["h"])
    assert r.status_code == 200 and r.json() == {"ok": True}
    commands = [c["command"] for c in bambu_device.mqtt_broker.commands]
    assert commands == ["project_file"]


def test_druckstart_ohne_gespeicherten_code_ist_400(client, world):
    printer = create_printer(client, world["h"])                 # ohne access_code
    r = client.post(url(f"{printer['id']}/print"),
                     json={"confirm": True, "remote_file": "a.3mf", "plate_gcode": "Metadata/plate_1.gcode"},
                     headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_code_missing"


# ---------- Zugangscode taucht in keiner Antwort auf ----------

def test_zugangscode_steht_in_keiner_antwort(client, world):
    printer = create_printer(client, world["h"], access_code=SECRET_CODE)
    pid = printer["id"]
    responses = [
        client.get(url(), headers=world["h"]),
        client.get(url(f"{pid}/status"), headers=world["h"]),
        client.patch(url(pid), json={"name": "x"}, headers=world["h"]),
    ]
    for r in responses:
        text = _all_response_texts(r)
        assert SECRET_CODE not in text, (r.request.url, text)


def test_anlegen_mit_code_gibt_code_nie_zurueck_nur_has_access_code(client, world):
    created = create_printer(client, world["h"], access_code=SECRET_CODE)
    assert SECRET_CODE not in json.dumps(created)
    assert created["has_access_code"] is True


def teardown_module(_module=None):
    """Sicherheitsnetz: löscht evtl. hängende Zugangscode-Credentials dieser Testdatei (eigene, über das
    `b3dp-`-Namenspräfix der Testnutzer -- nie fremde Daten). Die Drucker-Zeilen selbst räumt bereits
    `_own_printer_rows` nach jedem Test auf."""
    from hydrahive.credentials.store import delete_credential
    from hydrahive.db.connection import db

    with db() as conn:
        rows = conn.execute(
            "SELECT id, owner_username FROM module_bild3d_printers WHERE owner_username LIKE 'b3dp-%'"
        ).fetchall()
    for row in rows:
        try:
            delete_credential(row["owner_username"], f"bild3d_printer_{row['id']}")
        except Exception:                                          # noqa: BLE001 -- best effort
            pass


# --- Sicherheits-Review PR #504 ---------------------------------------------------------------------------------

def _api_key(client, headers) -> dict:
    r = client.post("/api/auth/apikeys", json={"name": "agent-profil"}, headers=headers)
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['key']}"}


@pytest.fixture
def own_keys_file(tmp_path, monkeypatch):
    from hydrahive.settings import settings
    monkeypatch.setattr(settings, "api_keys_config", tmp_path / "api_keys.json", raising=False)


@pytest.mark.parametrize("action,body", [
    ("print", {"confirm": True, "remote_file": "modell.3mf", "plate_gcode": "Metadata/plate_1.gcode"}),
    ("resume", None), ("pause", None), ("stop", None),
    ("upload", {"project_id": "x", "path": "a.3mf"}),
])
def test_m1_api_key_kann_drucker_nicht_steuern(client, world, own_keys_file, action, body):
    """M1: Druck/Steuerung/Upload nur mit Login-Sitzung – ein API-Key (z. B. Agent über fetch_url) bekommt 403."""
    printer = create_printer(client, world["h"], access_code="12345678")
    key = _api_key(client, world["h"])
    r = client.post(url(f"{printer['id']}/{action}"), json=body or {}, headers=key)
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "session_required"


def test_m1_api_key_darf_lesen(client, world, own_keys_file):
    create_printer(client, world["h"])
    key = _api_key(client, world["h"])
    assert client.get(url(), headers=key).status_code == 200


@pytest.mark.parametrize("bad", [{"remote_file": "../x.3mf"}, {"remote_file": "a\r\nb.3mf"},
                                 {"plate_gcode": "Metadata/plate_1.gcode;rm"}])
def test_n7_druckstart_eingaben_nach_muster(client, world, bad):
    printer = create_printer(client, world["h"], access_code="12345678")
    body = {"confirm": True, "remote_file": "modell.3mf", "plate_gcode": "Metadata/plate_1.gcode", **bad}
    r = client.post(url(f"{printer['id']}/print"), json=body, headers=world["h"])
    assert r.status_code == 400


def test_n8_seriennummer_nach_muster(client, world):
    r = client.post(url(), json={"name": "x", "host": "192.168.1.9", "serial": "AB/#+"}, headers=world["h"])
    assert r.status_code == 400


# ---------- Kamera ----------

def test_kamera_liefert_jpeg_ohne_code(client, world, monkeypatch):
    from backend.printer import routes as printer_routes

    printer = create_printer(client, world["h"], access_code=SECRET_CODE)
    jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 16 + b"\xff\xd9"
    seen = {}

    async def fake_snapshot(**kwargs):
        seen.update(kwargs)
        return jpeg, "c" * 64

    monkeypatch.setattr(printer_routes.camera, "snapshot", fake_snapshot)
    r = client.get(url(f"{printer['id']}/camera"), headers=world["h"])
    assert r.status_code == 200 and r.content == jpeg
    assert r.headers["content-type"] == "image/jpeg" and "no-store" in r.headers["cache-control"]
    assert seen["password"] == SECRET_CODE and SECRET_CODE not in r.headers.get("content-disposition", "")


def test_kamera_fremder_drucker_404_ohne_freigabe_403(client, world):
    printer = create_printer(client, world["h"], access_code=SECRET_CODE)
    assert client.get(url(f"{printer['id']}/camera"), headers=world["h2"]).status_code == 404
    assert client.get(url(f"{printer['id']}/camera"), headers=world["hn"]).status_code == 403


def test_kamera_fehler_ist_502_mit_code(client, world, monkeypatch):
    from backend.errors import Bild3dError
    from backend.printer import routes as printer_routes

    printer = create_printer(client, world["h"], access_code=SECRET_CODE)

    async def broken(**kwargs):
        raise Bild3dError("bild3d_printer_camera_failed", "Connection refused")

    monkeypatch.setattr(printer_routes.camera, "snapshot", broken)
    r = client.get(url(f"{printer['id']}/camera"), headers=world["h"])
    assert r.status_code == 502 and "bild3d_printer_camera_failed" in r.text
    assert SECRET_CODE not in r.text


def test_kamera_ohne_code_ist_400(client, world):
    printer = create_printer(client, world["h"])
    assert client.get(url(f"{printer['id']}/camera"), headers=world["h"]).status_code == 400
