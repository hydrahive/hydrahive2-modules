"""Upload einer `.3mf`/`.gcode.3mf` über implizites FTPS (Port 990, OpenBambuAPI `ftp.md`).

`ftplib.FTP_TLS` kennt nur explizites TLS (`AUTH TLS` nach Klartext-Connect); implizites TLS verlangt eine
eigene Socket-Klasse, die schon beim `connect()` TLS spricht (`_ImplicitTlsFtp`). Zertifikat-Pinning (TOFU)
wie bei MQTT; Host-Prüfung (privates Netz) unmittelbar vor dem Verbinden. `ftplib` ist synchron -- der Aufruf
läuft über `asyncio.to_thread`, damit er den Ereignis-Kreislauf nicht blockiert.
"""
from __future__ import annotations

import asyncio
import ftplib
import io
import logging

from ..errors import Bild3dError
from . import net_guard, tls_pin

logger = logging.getLogger(__name__)

FTPS_PORT = 990
CONNECT_TIMEOUT_S = 10.0
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
MQTT_USER = "bblp"


class _ImplicitTlsFtp(ftplib.FTP_TLS):
    """`ftplib.FTP_TLS`, das schon beim Verbinden TLS aufsetzt (implizit), statt `AUTH TLS` zu senden."""

    def connect(self, host="", port=0, timeout=-999, source_address=None):  # noqa: D102 - ftplib-Signatur
        self.host = host or self.host
        self.port = port or self.port or FTPS_PORT
        if timeout != -999:
            self.timeout = timeout
        self.sock = self._new_socket_tls()
        self.af = self.sock.family
        self.file = self.sock.makefile("r", encoding=self.encoding)
        self.welcome = self.getresp()
        return self.welcome

    def _new_socket_tls(self):
        import socket

        plain = socket.create_connection((self.host, self.port), self.timeout, source_address=self.source_address)
        return self.context.wrap_socket(plain, server_hostname=self._tls_server_hostname)


def _upload_failed(detail: str = "") -> Bild3dError:
    return Bild3dError("bild3d_printer_upload_failed", detail)


def _upload_sync(*, ip: str, port: int, serial: str, password: str, known_fingerprint: str | None,
                  remote_name: str, data: bytes) -> str:
    if len(data) > MAX_UPLOAD_BYTES:
        raise Bild3dError("bild3d_printer_file_too_large")
    ctx = tls_pin.unverified_context()
    client = _ImplicitTlsFtp()
    client.context = ctx
    client._tls_server_hostname = serial or None
    client.timeout = CONNECT_TIMEOUT_S
    try:
        client.connect(ip, port, timeout=CONNECT_TIMEOUT_S)
    except (OSError, ftplib.Error) as exc:
        raise Bild3dError("bild3d_printer_unreachable", type(exc).__name__) from exc
    sock = client.sock
    der_cert = sock.getpeercert(binary_form=True) if hasattr(sock, "getpeercert") else None
    if not der_cert:
        try:
            client.close()
        except Exception:                                          # noqa: BLE001
            pass
        raise _upload_failed("kein Zertifikat vom Drucker erhalten")
    try:
        fingerprint = tls_pin.check_or_pin(known_fingerprint, der_cert)
    except Bild3dError:
        # Zertifikatswechsel ist ein Fehler, kein stilles Weiter -- die Verbindung muss trotzdem zu, sonst
        # bleibt der Socket auf dem Fake-/echten Gerät offen (hängt z. B. den Server-Shutdown in Tests auf).
        try:
            client.close()
        except Exception:                                          # noqa: BLE001
            pass
        raise
    try:
        client.login(MQTT_USER, password)
        client.prot_p()
        with io.BytesIO(data) as buf:
            client.storbinary(f"STOR {remote_name}", buf)
    except ftplib.error_perm as exc:
        if "530" in str(exc) or "incorrect" in str(exc).lower():
            raise Bild3dError("bild3d_printer_auth_failed") from exc
        raise _upload_failed("vom Drucker abgelehnt") from exc
    except ftplib.Error as exc:
        raise _upload_failed(type(exc).__name__) from exc
    finally:
        try:
            client.quit()
        except Exception:                                          # noqa: BLE001 -- Abmelden ist best effort
            try:
                client.close()
            except Exception:                                      # noqa: BLE001
                pass
    return fingerprint


async def upload(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                  remote_name: str, data: bytes, port: int = FTPS_PORT) -> str:
    """Lädt `data` als `remote_name` auf den Drucker hoch. Gibt den (ggf. neuen) Zertifikat-Fingerprint
    zurück. Löst `Bild3dError` bei jedem Fehler (Netz, Auth, Zertifikat, Größe). `port` ist nur für Tests
    gedacht (Fake-Gerät auf einem freien Port statt 990)."""
    ip = net_guard.resolve_private_ip(host)
    return await asyncio.to_thread(
        _upload_sync, ip=ip, port=port, serial=serial, password=password, known_fingerprint=known_fingerprint,
        remote_name=remote_name, data=data)
