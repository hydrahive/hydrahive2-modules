"""Host-Prüfung der Drucker-Anbindung: nur private Netze werden akzeptiert (RFC1918, Link-Local, ULA, Loopback).

Öffentliche Adressen (auch per DNS aufgelöste) werden abgelehnt, sowohl bei der Anlage als auch vor jedem
Verbindungsversuch (dieselbe Funktion wird für beides genutzt)."""
from __future__ import annotations

import pytest

from backend.errors import Bild3dError
from backend.printer import net_guard


@pytest.mark.parametrize("host", ["192.168.1.50", "10.0.0.5", "172.16.3.3", "169.254.1.1"])
def test_private_ipv4_wird_akzeptiert(host):
    assert net_guard.resolve_private_ip(host) == host


@pytest.mark.parametrize("host", ["8.8.8.8", "1.1.1.1", "93.184.216.34"])
def test_oeffentliche_ipv4_wird_abgelehnt(host):
    with pytest.raises(Bild3dError) as err:
        net_guard.resolve_private_ip(host)
    assert err.value.code == "bild3d_printer_host_not_private"


def test_leerer_host_wird_abgelehnt():
    with pytest.raises(Bild3dError):
        net_guard.resolve_private_ip("")


def test_dns_name_der_auf_oeffentliche_ip_zeigt_wird_abgelehnt(monkeypatch):
    """DNS-Rebinding-Schutz: nicht nur der Name, sondern die aufgelöste IP wird geprüft."""
    import socket

    def fake_getaddrinfo(host, *a, **kw):
        return [(socket.AF_INET, None, None, "", ("93.184.216.34", 0))]

    monkeypatch.setattr(net_guard.socket, "getaddrinfo", fake_getaddrinfo)
    with pytest.raises(Bild3dError) as err:
        net_guard.resolve_private_ip("example.invalid")
    assert err.value.code == "bild3d_printer_host_not_private"


def test_dns_name_der_auf_private_ip_zeigt_wird_akzeptiert(monkeypatch):
    import socket

    def fake_getaddrinfo(host, *a, **kw):
        return [(socket.AF_INET, None, None, "", ("192.168.0.42", 0))]

    monkeypatch.setattr(net_guard.socket, "getaddrinfo", fake_getaddrinfo)
    assert net_guard.resolve_private_ip("drucker.lan") == "192.168.0.42"


def test_dns_fehler_wird_abgelehnt(monkeypatch):
    import socket

    def fake_getaddrinfo(host, *a, **kw):
        raise OSError("no such host")

    monkeypatch.setattr(net_guard.socket, "getaddrinfo", fake_getaddrinfo)
    with pytest.raises(Bild3dError):
        net_guard.resolve_private_ip("nicht-aufloesbar.invalid")


def test_validate_host_for_setup_nutzt_dieselbe_pruefung():
    net_guard.validate_host_for_setup("192.168.1.1")        # kein Fehler
    with pytest.raises(Bild3dError):
        net_guard.validate_host_for_setup("8.8.8.8")


@pytest.mark.parametrize("host", ["127.0.0.1", "127.1.2.3", "::1", "::ffff:127.0.0.1", "169.254.169.254"])
def test_loopback_und_metadaten_im_betrieb_gesperrt(host, monkeypatch):
    """Review #504 N1/N2: ein „Drucker“ auf Loopback spräche Dienste des Servers an; Metadaten-IP gesperrt."""
    monkeypatch.setattr(net_guard, "ALLOW_LOOPBACK", False)
    with pytest.raises(Bild3dError) as err:
        net_guard.resolve_private_ip(host)
    assert err.value.code == "bild3d_printer_host_not_private"


@pytest.mark.parametrize("name,ok", [("modell.3mf", True), ("Mein Modell_2.gcode.3mf", True),
                                     ("a\r\nDELE x.3mf", False), ("../x.3mf", False), ("x.stl", False),
                                     ("ftp:///http://x.3mf", False), ("a" * 130 + ".3mf", False)])
def test_remote_name_muster(name, ok):
    assert bool(net_guard.REMOTE_NAME.fullmatch(name)) is ok


@pytest.mark.parametrize("plate,ok", [("Metadata/plate_1.gcode", True), ("Metadata/plate_12.gcode", True),
                                      ("../Metadata/plate_1.gcode", False), ("Metadata/plate_1.gcode;x", False)])
def test_plate_muster(plate, ok):
    assert bool(net_guard.PLATE_GCODE.fullmatch(plate)) is ok
