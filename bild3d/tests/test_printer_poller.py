"""Periodischer Status-Poller der Drucker (`backend/printer/poller.py`): läuft ohne Drucker, überlebt
Fehler einzelner Drucker ohne den ganzen Lauf zu stoppen, und loggt NIE den Zugangscode -- weder bei Erfolg
noch bei Fehlern (Credential darf nie im Log-Text, auch nicht über eine Exception-Nachricht, auftauchen)."""
from __future__ import annotations

import asyncio
import json
import logging
import uuid
from pathlib import Path

import pytest

from backend.errors import Bild3dError
from backend.printer import credentials, poller, store

MODULE_DIR = Path(__file__).resolve().parents[1]
SECRET_CODE = "super-geheimer-zugangscode-42"


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def _own_printer_rows():
    from hydrahive.db.connection import db

    with db() as conn:
        mark = int(conn.execute("SELECT COALESCE(MAX(rowid), 0) FROM module_bild3d_printers").fetchone()[0])
    yield
    with db() as conn:
        conn.execute("DELETE FROM module_bild3d_printers WHERE rowid > ?", (mark,))


def _user() -> str:
    return f"b3dpoll-{uuid.uuid4().hex[:8]}"


def make_printer(owner_username: str) -> str:
    pid = store.create(owner=owner_username, owner_username=owner_username, name="H3C",
                        host="192.168.1.50", serial=f"SN-{uuid.uuid4().hex[:6]}")
    return pid


# --- läuft -----------------------------------------------------------------------------------------------------------

def test_tick_ohne_drucker_tut_nichts_und_kehrt_sofort_zurueck():
    run(poller.tick())      # darf nicht werfen


def test_tick_fragt_jeden_drucker_mit_zugangscode_ab(monkeypatch):
    owner = _user()
    pid = make_printer(owner)
    credentials.set_access_code(owner, pid, "192.168.1.50", SECRET_CODE)
    seen_calls = []

    async def fake_fetch_status(*, host, serial, password, known_fingerprint):
        seen_calls.append((host, serial, password))
        return {"print": {"gcode_state": "IDLE"}}, "fingerabdruck-123"

    monkeypatch.setattr(poller.client, "fetch_status", fake_fetch_status)
    run(poller.tick())

    assert seen_calls == [("192.168.1.50", store.get_owned(owner, pid)["serial"], SECRET_CODE)]
    row = store.get_owned(owner, pid)
    assert json.loads(row["last_status_json"]) == {"print": {"gcode_state": "IDLE"}}
    assert row["cert_fingerprint"] == "fingerabdruck-123"
    assert row["last_seen_at"] is not None


def test_drucker_ohne_zugangscode_wird_uebersprungen_ohne_fehler(caplog):
    owner = _user()
    make_printer(owner)                                  # kein set_access_code -> kein Code gespeichert
    with caplog.at_level(logging.WARNING):
        run(poller.tick())                                # darf nicht werfen
    assert "hat keinen Zugangscode gespeichert" in caplog.text


# --- überlebt Fehler ---------------------------------------------------------------------------------------------

def test_ein_fehlerhafter_drucker_haelt_die_anderen_nicht_auf(monkeypatch):
    owner = _user()
    pid_bad = make_printer(owner)
    pid_good = make_printer(owner)
    credentials.set_access_code(owner, pid_bad, "192.168.1.50", SECRET_CODE)
    credentials.set_access_code(owner, pid_good, "192.168.1.50", SECRET_CODE)

    async def fake_fetch_status(*, host, serial, password, known_fingerprint):
        if serial == store.get_owned(owner, pid_bad)["serial"]:
            raise Bild3dError("bild3d_printer_unreachable", "Zeitüberschreitung")
        return {"print": {"gcode_state": "IDLE"}}, "fp"

    monkeypatch.setattr(poller.client, "fetch_status", fake_fetch_status)
    run(poller.tick())                                     # darf trotz Fehler bei pid_bad nicht werfen

    assert store.get_owned(owner, pid_bad)["last_status_json"] is None       # nicht aktualisiert
    assert json.loads(store.get_owned(owner, pid_good)["last_status_json"]) == {"print": {"gcode_state": "IDLE"}}


def test_unerwartete_exception_eines_druckers_haelt_die_anderen_nicht_auf(monkeypatch):
    owner = _user()
    pid_bad = make_printer(owner)
    pid_good = make_printer(owner)
    credentials.set_access_code(owner, pid_bad, "192.168.1.50", SECRET_CODE)
    credentials.set_access_code(owner, pid_good, "192.168.1.50", SECRET_CODE)

    async def fake_fetch_status(*, host, serial, password, known_fingerprint):
        if serial == store.get_owned(owner, pid_bad)["serial"]:
            raise RuntimeError("unerwarteter Fehler, keine Bild3dError")
        return {"print": {"gcode_state": "IDLE"}}, "fp"

    monkeypatch.setattr(poller.client, "fetch_status", fake_fetch_status)
    run(poller.tick())                                     # darf nicht werfen, obwohl eine rohe Exception kam

    assert json.loads(store.get_owned(owner, pid_good)["last_status_json"]) == {"print": {"gcode_state": "IDLE"}}


# --- loggt NIE den Zugangscode ----------------------------------------------------------------------------------------

def test_erfolgreicher_poll_loggt_den_zugangscode_nie(caplog, monkeypatch):
    owner = _user()
    pid = make_printer(owner)
    credentials.set_access_code(owner, pid, "192.168.1.50", SECRET_CODE)

    async def fake_fetch_status(*, host, serial, password, known_fingerprint):
        return {"print": {"gcode_state": "IDLE"}}, "fp"

    monkeypatch.setattr(poller.client, "fetch_status", fake_fetch_status)
    with caplog.at_level(logging.DEBUG):
        run(poller.tick())
    assert SECRET_CODE not in caplog.text


def test_fehlerhafter_poll_loggt_den_zugangscode_nie_auch_nicht_ueber_die_fehlermeldung(caplog, monkeypatch):
    owner = _user()
    pid = make_printer(owner)
    credentials.set_access_code(owner, pid, "192.168.1.50", SECRET_CODE)

    async def fake_fetch_status(*, host, serial, password, known_fingerprint):
        # Selbst wenn der (fingierte) Fehler aus Versehen das Passwort in den Text packen würde, darf
        # unser Logging es nicht übernehmen -- poller.py loggt nur exc.code, nie exc.detail oder Freitext.
        raise Bild3dError("bild3d_printer_auth_failed", f"Passwort {password} abgelehnt")

    monkeypatch.setattr(poller.client, "fetch_status", fake_fetch_status)
    with caplog.at_level(logging.DEBUG):
        run(poller.tick())
    assert SECRET_CODE not in caplog.text


def test_fehlerhafter_poll_mit_roher_exception_loggt_den_zugangscode_nie(caplog, monkeypatch):
    owner = _user()
    pid = make_printer(owner)
    credentials.set_access_code(owner, pid, "192.168.1.50", SECRET_CODE)

    async def fake_fetch_status(*, host, serial, password, known_fingerprint):
        raise RuntimeError(f"Verbindung mit Passwort {password} abgebrochen")

    monkeypatch.setattr(poller.client, "fetch_status", fake_fetch_status)
    with caplog.at_level(logging.DEBUG):
        run(poller.tick())
    assert SECRET_CODE not in caplog.text
