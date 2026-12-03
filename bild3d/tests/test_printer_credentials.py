"""Zugangscode im Kern-Credential-Store: nie im Klartext, nie in einem Rückgabewert außer `get_access_code`."""
from __future__ import annotations

from hydrahive.credentials.store import delete_credential

from backend.printer import credentials as creds

USER = "test-printer-owner"
PID = "printer-1"


def teardown_function(_fn):
    delete_credential(USER, creds._name(PID))


def test_set_und_get_access_code():
    ok, err = creds.set_access_code(USER, PID, "192.168.1.50", "geheim-code-123")
    assert ok is True and err == ""
    assert creds.get_access_code(USER, PID) == "geheim-code-123"
    assert creds.has_access_code(USER, PID) is True


def test_leerer_code_wird_abgelehnt():
    ok, err = creds.set_access_code(USER, PID, "192.168.1.50", "   ")
    assert ok is False and err == "bild3d_printer_code_empty"
    assert creds.has_access_code(USER, PID) is False


def test_delete_entfernt_den_code():
    creds.set_access_code(USER, PID, "192.168.1.50", "geheim-code-123")
    assert creds.delete_access_code(USER, PID) is True
    assert creds.get_access_code(USER, PID) is None


def test_url_pattern_ist_konkreter_host_kein_wildcard():
    """has_concrete_host muss True sein, sonst würde der Credential nie automatisch passen."""
    from hydrahive.credentials.models import has_concrete_host
    from hydrahive.credentials.store import get_credential

    creds.set_access_code(USER, PID, "192.168.1.50", "geheim-code-123")
    cred = get_credential(USER, creds._name(PID))
    assert has_concrete_host(cred.url_pattern) is True


def test_name_ist_je_drucker_eindeutig():
    assert creds._name("a") != creds._name("b")
