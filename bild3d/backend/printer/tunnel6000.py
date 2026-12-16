"""Datei-Tunnel TCP :6000 der Bambu-Drucker: Upload in den internen Speicher (emmc) und Dateiliste -- ohne SD-Karte.

Warum: Der H3C hat keine SD-Karte; FTPS-`STOR` (990) antwortet dort `553 Could not create file`. Über :6000 schreibt
der Drucker in `/userdata/model/history/<name>` (`storage: "emmc"`), am 16.12.2026 an Tills H3C gemessen
(434 KB in 0,12 s, `result 0`). Eigener Code nach der öffentlichen Protokollbeschreibung von open-bamboo-networking
(research §6.4, §8.14, §9.06 -- nur gelesen, AGPL-Code nicht übernommen); Vorlage ist der eigene Spike
`_work/bambu/h3c/h3c.py` (Klasse `T6000`).

Rahmen (little-endian): 16 Byte Kopf `<III4x` = (Nutzlast-Länge, Magic, Folgenummer) + Nutzlast.
- Magic `0x0101013F`: Login, Nutzlast = Nutzer `bblp` (8 Byte, NUL-aufgefüllt) + Zugangscode (8 Byte).
  Antwort: 4 Byte, alles 0 = angemeldet.
- Magic `0x0102013F`: JSON. Zuerst `mtype 12291` (StartStreamEx), danach RPCs `mtype 12289` mit `cmdtype`
  (1 = Dateiliste, 5 = Upload, 7 = Speicher-Fähigkeiten) und eigener `sequence`; Antworten tragen dieselbe
  `sequence`. Upload: Init (`total`) -> Antwort `result 1` mit `chunk_size` (KiB) -> alle Stücke ohne
  Zwischenantwort (JSON + `\\n\\n` + Bytes), das letzte mit `file_md5` -> Schlussantwort `result 0`.

Sicherheit wie MQTT/FTPS: Host nur im privaten Netz (`net_guard`, die aufgelöste IP wird verbunden), Zertifikat per
Fingerprint gepinnt (`tls_pin`; der H3C nutzt auf 8883/6000/990 dasselbe Zertifikat, gemessen 16.12.2026),
Zugangscode nur als Argument aus `credentials.get_access_code`, nie geloggt. Antworten sind größenbegrenzt.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import random
import socket
import struct

from ..errors import Bild3dError
from . import net_guard, tls_pin

logger = logging.getLogger(__name__)

TUNNEL_PORT = 6000
CONNECT_TIMEOUT_S = 10.0
IO_TIMEOUT_S = 60.0
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
MAX_REPLY_BYTES = 8 * 1024 * 1024
MAX_SKIPPED_FRAMES = 2000            # fremde Rahmen (z. B. Push-Meldungen), bevor wir aufgeben
USER = b"bblp"
MAGIC_LOGIN = 0x0101013F
MAGIC_CTRL = 0x0102013F
MTYPE_STREAM = 12291
MTYPE_CTRL = 12289
CMD_LIST = 1
CMD_UPLOAD = 5
CMD_ABILITY = 7
RESULT_OK = 0
RESULT_CONTINUE = 1
RESULT_RESUME = 19                   # Spike: Init darf auch 19 liefern, danach geht es normal weiter
STORAGE = "emmc"
_HEADER = struct.Struct("<III4x")


def _proto(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_printer_protocol_error", detail)


def _json(obj: dict) -> bytes:
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


class Tunnel6000:
    """Eine kurzlebige Verbindung (synchron, läuft über `asyncio.to_thread`). Als Kontextmanager nutzen."""

    def __init__(self, *, ip: str, serial: str, password: str, known_fingerprint: str | None,
                 port: int = TUNNEL_PORT) -> None:
        self._ip, self._port, self._serial = ip, port, serial
        self._password = password
        self._known = known_fingerprint
        self.cert_fingerprint: str | None = None
        self._sock = None
        self._seq = random.randint(1, 0x7FFFFFFF)
        self._cmd = 1

    def __enter__(self) -> "Tunnel6000":
        self.connect()
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def connect(self) -> None:
        try:
            plain = socket.create_connection((self._ip, self._port), CONNECT_TIMEOUT_S)
        except OSError as exc:
            raise Bild3dError("bild3d_printer_unreachable", f":6000 {type(exc).__name__}") from exc
        try:
            self._sock = tls_pin.unverified_context().wrap_socket(plain, server_hostname=self._serial or None)
        except OSError as exc:
            plain.close()
            raise Bild3dError("bild3d_printer_unreachable", f":6000 TLS {type(exc).__name__}") from exc
        try:
            der = self._sock.getpeercert(binary_form=True)
            if not der:
                raise _proto("kein Zertifikat vom Drucker erhalten")
            self.cert_fingerprint = tls_pin.check_or_pin(self._known, der)
            self._sock.settimeout(IO_TIMEOUT_S)
            self._login()
        except BaseException:
            self.close()
            raise

    def close(self) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def _login(self) -> None:
        if not self._password or not self._password.isascii():
            raise Bild3dError("bild3d_printer_auth_failed")
        code = self._password.encode("ascii")[:8]
        try:
            self._send(MAGIC_LOGIN, USER.ljust(8, b"\0") + code.ljust(8, b"\0"))
            _magic, payload = self._read()
        except Bild3dError as exc:
            if exc.code == "bild3d_printer_unreachable":      # Drucker legt bei falschem Code einfach auf
                raise Bild3dError("bild3d_printer_auth_failed") from None
            raise
        if payload.strip(b"\0"):
            raise Bild3dError("bild3d_printer_auth_failed")
        self._send(MAGIC_CTRL, _json({"sequence": 0, "mtype": MTYPE_STREAM, "req": {
            "t_av": 0, "mtype": MTYPE_CTRL, "peer_t": 3, "pid": "", "ver": ""}}))
        _magic, payload = self._read()
        reply = self._parse(payload)
        if reply is None or reply.get("result") not in (0, None):
            raise _proto("Tunnel-Start abgelehnt")

    def _send(self, magic: int, payload: bytes) -> None:
        self._seq = (self._seq + 1) & 0xFFFFFFFF
        try:
            self._sock.sendall(_HEADER.pack(len(payload), magic, self._seq) + payload)
        except OSError as exc:
            raise Bild3dError("bild3d_printer_unreachable", f":6000 senden {type(exc).__name__}") from exc

    def _recvn(self, n: int) -> bytes:
        buf = bytearray()
        while len(buf) < n:
            try:
                chunk = self._sock.recv(n - len(buf))
            except OSError as exc:
                raise Bild3dError("bild3d_printer_unreachable", f":6000 lesen {type(exc).__name__}") from exc
            if not chunk:
                raise Bild3dError("bild3d_printer_unreachable", ":6000 Verbindung geschlossen")
            buf += chunk
        return bytes(buf)

    def _read(self) -> tuple[int, bytes]:
        length, magic, _seq = _HEADER.unpack(self._recvn(_HEADER.size))
        if length > MAX_REPLY_BYTES:
            raise _proto("Antwort zu groß")
        return magic, (self._recvn(length) if length else b"")

    @staticmethod
    def _parse(payload: bytes) -> dict | None:
        try:
            data = json.loads(payload.split(b"\n\n", 1)[0].decode("utf-8"), parse_constant=lambda _c: None)
        except (UnicodeDecodeError, ValueError):
            return None
        return data if isinstance(data, dict) else None

    def _rpc(self, cmdtype: int, req: dict) -> int:
        seq = self._cmd
        self._cmd += 1
        self._send(MAGIC_CTRL, _json({"mtype": MTYPE_CTRL, "cmdtype": cmdtype, "sequence": seq, "req": req}))
        return seq

    def _reply(self, seq: int) -> dict:
        for _ in range(MAX_SKIPPED_FRAMES):
            _magic, payload = self._read()
            data = self._parse(payload)
            if data is not None and data.get("sequence") == seq:
                return data
        raise _proto("keine passende Antwort")

    def ability(self) -> dict:
        return self._reply(self._rpc(CMD_ABILITY, {"peer": "studio", "api_version": 2}))

    def list_files(self, storage: str = STORAGE) -> dict:
        return self._reply(self._rpc(CMD_LIST, {"api_version": 2, "notify": "DETAIL", "type": "model",
                                                "storage": storage}))

    def upload(self, data: bytes, name: str, storage: str = STORAGE) -> dict:
        seq = self._rpc(CMD_UPLOAD, {"type": "model", "storage": storage, "path": name, "total": len(data)})
        init = self._reply(seq)
        if init.get("result") not in (RESULT_CONTINUE, RESULT_RESUME):
            return init
        try:
            chunk = int((init.get("reply") or {}).get("chunk_size")) * 1024
        except (TypeError, ValueError):
            raise _proto("Upload-Init ohne chunk_size") from None
        if chunk <= 0 or chunk > MAX_REPLY_BYTES:
            raise _proto("chunk_size unplausibel")
        md5 = hashlib.md5(data).hexdigest()
        offsets = range(0, len(data), chunk) if data else [0]
        for frag, off in enumerate(offsets):
            part = data[off:off + chunk]
            req = {"frag_id": frag, "offset": off, "size": len(part)}
            if off + chunk >= len(data):
                req["file_md5"] = md5
            body = _json({"mtype": MTYPE_CTRL, "cmdtype": CMD_UPLOAD, "sequence": seq, "req": req})
            self._send(MAGIC_CTRL, body + b"\n\n" + part)
        return self._reply(seq)


def files_of(reply: dict) -> list[dict]:
    """Dateiliste in feste Form bringen: [{name, size, time}] -- Feldnamen des Druckers tolerant lesen."""
    inner = reply.get("reply") if isinstance(reply.get("reply"), dict) else reply
    items = None
    for key in ("file_lists", "file_list", "files", "list"):
        if isinstance(inner.get(key), list):
            items = inner[key]
            break
    out = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        name = item.get("name") or item.get("file_name") or item.get("path")
        if not isinstance(name, str):
            continue
        out.append({"name": name.rsplit("/", 1)[-1], "size": item.get("size"), "time": item.get("time")})
    return out


def _upload_sync(*, ip: str, port: int, serial: str, password: str, known_fingerprint: str | None,
                 remote_name: str, data: bytes) -> tuple[dict, str | None]:
    with Tunnel6000(ip=ip, serial=serial, password=password, known_fingerprint=known_fingerprint,
                    port=port) as tunnel:
        reply = tunnel.upload(data, remote_name)
        fingerprint = tunnel.cert_fingerprint
    if reply.get("result") != RESULT_OK:
        raise Bild3dError("bild3d_printer_upload_failed", f":6000 result {reply.get('result')!r}")
    return {"result": RESULT_OK, "storage": STORAGE, "bytes": len(data),
            "md5": hashlib.md5(data).hexdigest()}, fingerprint


def _list_sync(*, ip: str, port: int, serial: str, password: str,
               known_fingerprint: str | None) -> tuple[list[dict], str | None]:
    with Tunnel6000(ip=ip, serial=serial, password=password, known_fingerprint=known_fingerprint,
                    port=port) as tunnel:
        reply = tunnel.list_files()
        fingerprint = tunnel.cert_fingerprint
    if reply.get("result") not in (RESULT_OK, None):
        raise _proto(f"Dateiliste result {reply.get('result')!r}")
    return files_of(reply), fingerprint


def check_name(remote_name: str) -> None:
    if not net_guard.REMOTE_NAME.fullmatch(remote_name or ""):
        raise Bild3dError("bild3d_printer_bad_input", "Dateiname: nur Buchstaben, Ziffern, . _ - und Leerzeichen")


async def upload(*, host: str, serial: str, password: str, known_fingerprint: str | None, remote_name: str,
                 data: bytes, port: int = TUNNEL_PORT) -> tuple[dict, str | None]:
    """Lädt `data` als `remote_name` in den internen Speicher (emmc). Gibt (Ergebnis, Fingerprint) zurück;
    `Bild3dError` bei jedem Fehler. `port` nur für Tests (Fake-Gerät)."""
    check_name(remote_name)
    if len(data) > MAX_UPLOAD_BYTES:
        raise Bild3dError("bild3d_printer_file_too_large")
    ip = net_guard.resolve_private_ip(host)
    return await asyncio.to_thread(_upload_sync, ip=ip, port=port, serial=serial, password=password,
                                   known_fingerprint=known_fingerprint, remote_name=remote_name, data=data)


async def list_files(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                     port: int = TUNNEL_PORT) -> tuple[list[dict], str | None]:
    """Modell-Dateien im internen Speicher: [{name, size, time}] und Fingerprint."""
    ip = net_guard.resolve_private_ip(host)
    return await asyncio.to_thread(_list_sync, ip=ip, port=port, serial=serial, password=password,
                                   known_fingerprint=known_fingerprint)
