"""Agentenwerkzeuge der Drucker-Anbindung (`backend/printer/tools.py`): es gibt absichtlich KEIN
Start-Werkzeug (Zieldokument §4: Agenten dürfen höchstens lesen und vorbereiten), ein Agent ohne die
Freigabe `bild3d.printer` wird abgelehnt, und `printer_upload` lädt nur hoch -- es startet nie einen Druck."""
from __future__ import annotations

import asyncio
import uuid
from pathlib import Path

import pytest

from backend.printer import PRINTER_TOOLS, tools as printer_tools
from backend.printer import store as printer_store
from hydrahive.access import capabilities
from hydrahive.api.middleware import users
from hydrahive.modules.manifest import ModuleManifest
from hydrahive.tools import ToolContext

MODULE_DIR = Path(__file__).resolve().parents[1]


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def _catalog(monkeypatch):
    catalog = capabilities.Catalog.with_core()
    catalog.register_module(ModuleManifest.load(MODULE_DIR / "manifest.json"))
    monkeypatch.setattr(capabilities, "CATALOG", catalog)


@pytest.fixture(autouse=True)
def _own_printer_rows():
    from hydrahive.db.connection import db

    with db() as conn:
        mark = int(conn.execute("SELECT COALESCE(MAX(rowid), 0) FROM module_bild3d_printers").fetchone()[0])
    yield
    with db() as conn:
        conn.execute("DELETE FROM module_bild3d_printers WHERE rowid > ?", (mark,))


def _user(role: str) -> str:
    name = f"b3dt-{role}-{uuid.uuid4().hex[:8]}"
    users.create(name, "testpass123", role)
    return name


@pytest.fixture
def admin() -> str:
    return _user("admin")


@pytest.fixture
def normal() -> str:
    return _user("user")


def ctx_for(user: str, workspace: Path) -> ToolContext:
    return ToolContext(session_id="s-test", agent_id="a-test", user_id=user, workspace=workspace)


def make_printer(owner_username: str, **extra) -> str:
    return printer_store.create(owner=users.get_by_username(owner_username)["user_id"],
                                 owner_username=owner_username, name="H3C", host="192.168.1.50",
                                 serial="BAMBU-SN-1", **extra)


# --- Kein Start-Werkzeug existiert -------------------------------------------------------------------------------------

def test_kein_start_werkzeug_existiert():
    names = {t.name for t in PRINTER_TOOLS}
    assert names == {"printer_list", "printer_status", "printer_upload"}
    assert not any("start" in n or "print" == n or n.endswith("_print") for n in names)


def test_keine_funktion_im_modul_heisst_start_oder_print_etwas():
    """Zweite Absicherung: auch indirekt gibt es im Werkzeug-Modul keinen Pfad zum Druckstart."""
    public_names = [n for n in dir(printer_tools) if not n.startswith("_")]
    assert "PRINTER_START" not in public_names and "PRINTER_PRINT" not in public_names


# --- Agent ohne Freigabe wird abgelehnt ----------------------------------------------------------------------------

def test_agent_ohne_freigabe_wird_bei_printer_list_abgelehnt(workspace, normal):
    result = run(printer_tools.PRINTER_LIST.execute({}, ctx_for(normal, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_forbidden"


def test_agent_ohne_freigabe_wird_bei_printer_status_abgelehnt(workspace, normal):
    result = run(printer_tools.PRINTER_STATUS.execute({"printer_id": "egal"}, ctx_for(normal, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_forbidden"


def test_agent_ohne_freigabe_wird_bei_printer_upload_abgelehnt(workspace, normal):
    (workspace / "modell.3mf").write_bytes(b"x" * 10)
    result = run(printer_tools.PRINTER_UPLOAD.execute(
        {"printer_id": "egal", "path": "modell.3mf"}, ctx_for(normal, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_forbidden"


def test_admin_darf_printer_list_auch_ohne_eigene_drucker(workspace, admin):
    result = run(printer_tools.PRINTER_LIST.execute({}, ctx_for(admin, workspace)))
    assert result.success and result.output["printers"] == []


# --- printer_upload lädt nur hoch, startet nie etwas -----------------------------------------------------------------

def test_printer_upload_laedt_hoch_ohne_zugangscode_ist_400(workspace, admin):
    pid = make_printer(admin)
    (workspace / "modell.3mf").write_bytes(b"x" * 10)
    result = run(printer_tools.PRINTER_UPLOAD.execute(
        {"printer_id": pid, "path": "modell.3mf"}, ctx_for(admin, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_printer_code_missing"


def test_printer_upload_ruft_nur_ftps_upload_auf_nie_start_print(workspace, admin, monkeypatch):
    from backend.printer import credentials, ftps

    pid = make_printer(admin)
    monkeypatch.setattr(credentials, "get_access_code", lambda username, printer_id: "codiger-code")
    calls = {"upload": 0, "start_print": 0}

    async def fake_upload(**kwargs):
        calls["upload"] += 1
        return "neuer-fingerprint"

    def boom_start_print(*args, **kwargs):
        calls["start_print"] += 1
        raise AssertionError("printer_upload darf start_print niemals aufrufen")

    monkeypatch.setattr(printer_tools.ftps, "upload", fake_upload)
    monkeypatch.setattr(printer_tools.client, "start_print", boom_start_print)
    (workspace / "modell.3mf").write_bytes(b"x" * 10)

    result = run(printer_tools.PRINTER_UPLOAD.execute(
        {"printer_id": pid, "path": "modell.3mf"}, ctx_for(admin, workspace)))

    assert result.success and result.output["ok"] is True
    assert calls == {"upload": 1, "start_print": 0}
    assert "startet" not in result.output["note"].lower() or "keine" in result.output["note"].lower()


def test_printer_upload_akzeptiert_nur_3mf_dateien(workspace, admin, monkeypatch):
    from backend.printer import credentials

    pid = make_printer(admin)
    monkeypatch.setattr(credentials, "get_access_code", lambda username, printer_id: "codiger-code")
    (workspace / "nicht-erlaubt.gcode").write_bytes(b"x" * 10)
    result = run(printer_tools.PRINTER_UPLOAD.execute(
        {"printer_id": pid, "path": "nicht-erlaubt.gcode"}, ctx_for(admin, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_printer_bad_input"


def test_printer_upload_fremder_drucker_ist_not_found(workspace, admin, normal):
    pid = make_printer(normal)
    (workspace / "modell.3mf").write_bytes(b"x" * 10)
    result = run(printer_tools.PRINTER_UPLOAD.execute(
        {"printer_id": pid, "path": "modell.3mf"}, ctx_for(admin, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_printer_not_found"


# --- printer_status --------------------------------------------------------------------------------------------------

def test_printer_status_ohne_printer_id_ist_bad_input(workspace, admin):
    result = run(printer_tools.PRINTER_STATUS.execute({}, ctx_for(admin, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_printer_bad_input"


def test_printer_status_noch_kein_status_eingetroffen(workspace, admin):
    pid = make_printer(admin)
    result = run(printer_tools.PRINTER_STATUS.execute({"printer_id": pid}, ctx_for(admin, workspace)))
    assert result.success and result.output["status"] is None


def test_m2_upload_folgt_keinem_symlink(tmp_path):
    """Review #504 M2: Lesen mit O_NOFOLLOW – ein Symlink (auch nach der Prüfung getauscht) wird nicht gelesen."""
    from backend.errors import Bild3dError
    from backend.images import read_regular_file

    geheim = tmp_path / "geheim.txt"
    geheim.write_text("x", encoding="utf-8")
    link = tmp_path / "modell.3mf"
    link.symlink_to(geheim)
    with pytest.raises(Bild3dError):
        read_regular_file(link, 1024)
