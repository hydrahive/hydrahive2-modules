"""Host-Prüfung für Drucker: nur private Netze (RFC1918, Link-Local, ULA). Loopback NUR in Tests (`ALLOW_LOOPBACK`).

Anders als `hydrahive.net.ssrf` (das alles Interne SPERRT, weil es gegen SSRF bei ausgehenden Web-Requests
schützt) brauchen wir hier das Gegenteil: Ein Drucker MUSS im eigenen, privaten Netz stehen -- jede öffentliche
Adresse wird abgelehnt, auch wenn sie erreichbar wäre. So bleibt sicher ausgeschlossen, dass ein Modul auf
Zuruf mit einem Host im Internet spricht.

Geprüft wird bei der Anlage UND vor jedem Verbindungsversuch (`resolve_private_ip`): der Hostname wird per DNS
aufgelöst und die aufgelöste IP geprüft, nicht nur der eingegebene Name (DNS-Rebinding). `resolve_private_ip`
liefert absichtlich nur die ERSTE aufgelöste Adresse zurück und diese wird dann auch verbunden (gepinnt) --
ein zweiter Lookup zwischen Prüfung und Connect ist nicht erlaubt.
"""
from __future__ import annotations

import ipaddress
import re
import socket

from ..errors import Bild3dError

# Sicherheits-Review PR #504, N1: Loopback ist im Betrieb GESPERRT – ein „Drucker“ auf 127.0.0.1 spräche Dienste
# des Servers selbst an. Tests (Fake-Gerät auf 127.0.0.1) schalten es per Fixture ein.
ALLOW_LOOPBACK = False
_LOOPBACK = [ipaddress.ip_network("127.0.0.0/8"), ipaddress.ip_network("::1/128")]
# N2: Cloud-Metadaten-Adresse ausdrücklich gesperrt, obwohl Link-Local.
_BLOCKED = [ipaddress.ip_network("169.254.169.254/32")]
# N6/N7/N8: Eingaben, die in FTP-Namen, MQTT-Topics und Druckbefehle gelangen, nur nach festen Mustern.
REMOTE_NAME = re.compile(r"[A-Za-z0-9._ -]{1,128}\.(gcode\.)?3mf", re.IGNORECASE)
PLATE_GCODE = re.compile(r"Metadata/plate_\d{1,2}\.gcode")
SERIAL = re.compile(r"[A-Za-z0-9]{6,32}")

_PRIVATE_RANGES = [
    ipaddress.ip_network("10.0.0.0/8"),       # RFC1918
    ipaddress.ip_network("172.16.0.0/12"),    # RFC1918
    ipaddress.ip_network("192.168.0.0/16"),   # RFC1918
    ipaddress.ip_network("169.254.0.0/16"),   # Link-Local
    ipaddress.ip_network("fc00::/7"),         # ULA
    ipaddress.ip_network("fe80::/10"),        # Link-Local v6
]


def _bad_host(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_printer_host_not_private", detail)


def _is_private(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if any(ip in net for net in _BLOCKED):
        return False
    if any(ip in net for net in _LOOPBACK):
        return ALLOW_LOOPBACK
    return any(ip in net for net in _PRIVATE_RANGES)


def validate_host_for_setup(host: str) -> None:
    """Bei Anlage/Änderung: der eingetragene Host (oder jede seiner DNS-Adressen) muss privat sein."""
    resolve_private_ip(host)


def resolve_private_ip(host: str) -> str:
    """Löst `host` auf und liefert die erste Adresse zurück -- nur wenn ALLE aufgelösten Adressen privat
    sind. Wird unmittelbar vor dem Verbinden erneut aufgerufen (DNS-Rebinding-Schutz: der Rückgabewert wird
    gepinnt, es gibt keinen zweiten Lookup zwischen Prüfung und Connect)."""
    if not host or not host.strip():
        raise _bad_host("Host fehlt")
    host = host.strip()
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        if not _is_private(literal):
            raise _bad_host("Adresse liegt nicht in einem privaten Netz")
        return str(literal)
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except OSError:
        raise _bad_host("Name lässt sich nicht auflösen") from None
    addrs = []
    for info in infos:
        addr = info[4][0]
        try:
            ip = ipaddress.ip_address(addr)
        except ValueError:
            continue
        if not _is_private(ip):
            raise _bad_host("eine aufgelöste Adresse liegt nicht in einem privaten Netz")
        addrs.append(str(ip))
    if not addrs:
        raise _bad_host("Name lässt sich nicht auflösen")
    return addrs[0]
