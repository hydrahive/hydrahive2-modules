"""Minimaler MQTT-3.1.1-Client (asyncio + ssl) für Bambu-Drucker -- paho ist im Server-venv NICHT installiert.

Ablauf: Host-Prüfung (privates Netz, DNS-Rebinding-sicher: die aufgelöste IP wird verbunden, nicht der Name)
-> TLS-Verbindung ohne CA-Prüfung -> Zertifikat gegen den gemerkten Fingerprint prüfen (TOFU, `tls_pin`) ->
CONNECT (Nutzer `bblp`, Passwort = Zugangscode) -> SUBSCRIBE `device/<SN>/report` -> beliebig oft PUBLISH auf
`device/<SN>/request` und Reports lesen -> PINGREQ bei Leerlauf -> DISCONNECT.

Nur das Paketformat steht in `mqtt_wire.py`; hier geht es um Verbindung, Zeitlimits und Fehlerzuordnung.
"""
from __future__ import annotations

import asyncio
import logging

from ..errors import Bild3dError
from . import mqtt_wire as wire
from . import net_guard, tls_pin

logger = logging.getLogger(__name__)

MQTT_PORT = 8883
MAX_PACKET_BYTES = 1 * 1024 * 1024       # Paketlängen-Grenze laut Auftrag
CONNECT_TIMEOUT_S = 10.0
READ_TIMEOUT_S = 15.0
KEEP_ALIVE_S = 30


def _protocol_error(detail: str = "") -> Bild3dError:
    return Bild3dError("bild3d_printer_protocol_error", detail)


class BambuMqttClient:
    """Eine kurzlebige Verbindung für genau einen Vorgang (Status abfragen, einen Befehl senden). Wird als
    `async with` genutzt; öffnet und schließt die Verbindung selbst."""

    def __init__(self, *, host: str, serial: str, username: str, password: str,
                 known_fingerprint: str | None, port: int = MQTT_PORT) -> None:
        self._host = host
        self._port = port                 # überschreibbar nur für Tests (Fake-Gerät auf freiem Port statt 8883)
        self._serial = serial
        self._username = username
        self._password = password
        self._known_fingerprint = known_fingerprint
        self.cert_fingerprint: str | None = None
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._packet_id = 0

    async def __aenter__(self) -> "BambuMqttClient":
        await self._connect()
        return self

    async def __aexit__(self, *exc) -> None:
        await self.close()

    async def _connect(self) -> None:
        ip = net_guard.resolve_private_ip(self._host)   # erneute Prüfung unmittelbar vor dem Connect (Rebinding)
        ctx = tls_pin.unverified_context()
        try:
            self._reader, self._writer = await asyncio.wait_for(
                asyncio.open_connection(ip, self._port, ssl=ctx, server_hostname=self._serial or None),
                timeout=CONNECT_TIMEOUT_S,
            )
        except (OSError, asyncio.TimeoutError) as exc:
            raise Bild3dError("bild3d_printer_unreachable", type(exc).__name__) from exc
        try:
            ssl_obj = self._writer.get_extra_info("ssl_object")
            der_cert = ssl_obj.getpeercert(binary_form=True) if ssl_obj else None
            if not der_cert:
                raise _protocol_error("kein Zertifikat vom Drucker erhalten")
            self.cert_fingerprint = tls_pin.check_or_pin(self._known_fingerprint, der_cert)
            await self._handshake()
        except BaseException:
            # Bricht die Verbindung bei Zertifikat- oder Handshake-Fehlern sofort ab, statt den Socket offen zu
            # lassen (sonst hängt z. B. `Server.wait_closed()` beim Fake-Gerät auf eine nie geschlossene Verbindung).
            self._writer.close()
            raise

    async def _write(self, data: bytes) -> None:
        if len(data) > MAX_PACKET_BYTES:
            raise _protocol_error("Paket überschreitet die Größengrenze")
        self._writer.write(data)
        await self._writer.drain()

    async def _read_packet(self) -> tuple[int, int, bytes]:
        """(Pakettyp, Flags, Rumpf) -- mit Zeitlimit und Größengrenze."""
        try:
            first = (await asyncio.wait_for(self._reader.readexactly(1), timeout=READ_TIMEOUT_S))[0]
            length = await asyncio.wait_for(
                wire.read_remaining_length(self._reader, MAX_PACKET_BYTES), timeout=READ_TIMEOUT_S)
            body = await asyncio.wait_for(self._reader.readexactly(length), timeout=READ_TIMEOUT_S)
        except asyncio.IncompleteReadError as exc:
            raise Bild3dError("bild3d_printer_unreachable", "Verbindung abgebrochen") from exc
        except asyncio.TimeoutError as exc:
            raise Bild3dError("bild3d_printer_unreachable", "Zeitüberschreitung") from exc
        except wire.MqttWireError as exc:
            raise _protocol_error(str(exc)) from exc
        return first >> 4, first & 0x0F, body

    async def _handshake(self) -> None:
        await self._write(wire.build_connect(
            client_id=f"hydrahive-bild3d-{self._serial or 'x'}"[:23], username=self._username,
            password=self._password, keep_alive_s=KEEP_ALIVE_S))
        ptype, _flags, body = await self._read_packet()
        if ptype != wire.CONNACK or len(body) < 2:
            raise _protocol_error("CONNACK erwartet")
        code = body[1]
        if code == 0x04 or code == 0x05:
            raise Bild3dError("bild3d_printer_auth_failed")
        if code != wire.CONNACK_OK:
            raise _protocol_error(wire.CONNACK_TEXT.get(code, f"Code {code}"))

    async def subscribe_report(self) -> None:
        self._packet_id += 1
        await self._write(wire.build_subscribe(self._packet_id, f"device/{self._serial}/report"))
        ptype, _flags, _body = await self._read_packet()
        if ptype != wire.SUBACK:
            raise _protocol_error("SUBACK erwartet")

    async def publish_request(self, payload: bytes) -> None:
        await self._write(wire.build_publish(f"device/{self._serial}/request", payload))

    async def read_report(self) -> bytes | None:
        """Liest Pakete, bis ein PUBLISH auf dem erwarteten Topic kommt, oder `None` bei PINGRESP/Füllpaketen."""
        ptype, flags, body = await self._read_packet()
        if ptype == wire.PUBLISH:
            topic, payload = wire.parse_publish(flags, body)
            if topic == f"device/{self._serial}/report":
                return payload
            return None
        if ptype == wire.PINGRESP:
            return None
        raise _protocol_error(f"unerwarteter Pakettyp {ptype}")

    async def ping(self) -> None:
        await self._write(wire.build_pingreq())

    async def close(self) -> None:
        if self._writer is None:
            return
        try:
            await self._write(wire.build_disconnect())
        except Exception as exc:                                  # noqa: BLE001 -- Abmelden ist best effort
            logger.debug("bild3d: MQTT-Disconnect fehlgeschlagen (%s)", type(exc).__name__)
        self._writer.close()
        try:
            await self._writer.wait_closed()
        except Exception:                                          # noqa: BLE001
            pass
        self._writer = None
        self._reader = None
