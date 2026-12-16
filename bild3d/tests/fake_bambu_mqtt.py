"""Fake-MQTT-Seite des Bambu-Fake-Geräts: nimmt CONNECT/SUBSCRIBE/PUBLISH entgegen, antwortet wie ein echter
Drucker (CONNACK, SUBACK, PUBLISH auf `device/<SN>/report`). Nutzt dieselbe Paketkodierung wie der Client
(`backend/printer/mqtt_wire.py`) -- das ist das Protokoll, kein Produktionscode, daher ok fürs Fake.
"""
from __future__ import annotations

import asyncio
import json
import ssl
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.printer import mqtt_wire as wire  # noqa: E402


class FakeMqttBroker:
    def __init__(self, *, serial: str, access_code: str, cert_path: Path, key_path: Path) -> None:
        self.serial = serial
        self.access_code = access_code
        self.cert_path, self.key_path = cert_path, key_path
        self.commands: list[dict] = []           # jeder empfangene print.*-/system.*-Befehl (system mit _topic)
        self.reject_auth = False
        self.report_payload: dict = {"print": {"gcode_state": "IDLE", "nozzle_temper": 25.0,
                                                 "bed_temper": 25.0, "mc_percent": 0,
                                                 "ams": {"ams": []}}}
        self._server: asyncio.base_events.Server | None = None
        self.port = 0

    def _ssl_context(self) -> ssl.SSLContext:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(self.cert_path), str(self.key_path))
        return ctx

    async def start(self, host: str = "127.0.0.1") -> int:
        ctx = self._ssl_context()
        self._server = await asyncio.start_server(self._handle, host, 0, ssl=ctx)
        self.port = self._server.sockets[0].getsockname()[1]
        return self.port

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            await self._session(reader, writer)
        except (asyncio.IncompleteReadError, ConnectionError, wire.MqttWireError):
            pass
        finally:
            writer.close()

    async def _session(self, reader, writer) -> None:
        first = (await reader.readexactly(1))[0]
        ptype = first >> 4
        length = await wire.read_remaining_length(reader, 1024 * 1024)
        body = await reader.readexactly(length)
        if ptype != wire.CONNECT:
            return
        ok, username, password = self._parse_connect(body)
        if not ok or username != "bblp" or password != self.access_code or self.reject_auth:
            writer.write(bytes([wire.CONNACK << 4, 2, 0, 0x04]))
            await writer.drain()
            return
        writer.write(bytes([wire.CONNACK << 4, 2, 0, wire.CONNACK_OK]))
        await writer.drain()
        subscribed = False
        while True:
            first = (await reader.readexactly(1))[0]
            ptype, flags = first >> 4, first & 0x0F
            length = await wire.read_remaining_length(reader, 1024 * 1024)
            body = await reader.readexactly(length)
            if ptype == wire.SUBSCRIBE:
                packet_id = int.from_bytes(body[:2], "big")
                writer.write(bytes([wire.SUBACK << 4]) + wire.encode_remaining_length(3) +
                             packet_id.to_bytes(2, "big") + bytes([0]))
                await writer.drain()
                subscribed = True
            elif ptype == wire.PUBLISH:
                topic, payload = wire.parse_publish(flags, body)
                if topic == f"device/{self.serial}/request":
                    await self._on_request(writer, payload, subscribed)
            elif ptype == wire.PINGREQ:
                writer.write(bytes([wire.PINGRESP << 4, 0]))
                await writer.drain()
            elif ptype == wire.DISCONNECT:
                return
            else:
                return

    def _parse_connect(self, body: bytes) -> tuple[bool, str, str]:
        try:
            proto, offset = wire.decode_string(body, 0)
            if proto != "MQTT":
                return False, "", ""
            offset += 2  # Level + Flags
            offset += 2  # Keep-Alive
            client_id, offset = wire.decode_string(body, offset)
            username, offset = wire.decode_string(body, offset)
            password, offset = wire.decode_string(body, offset)
            return True, username, password
        except wire.MqttWireError:
            return False, "", ""

    async def _on_request(self, writer, payload: bytes, subscribed: bool) -> None:
        try:
            data = json.loads(payload.decode("utf-8"))
        except ValueError:
            return
        if "pushing" in data and data["pushing"].get("command") == "pushall":
            if subscribed:
                await self._send_report(writer, self.report_payload)
        elif "print" in data:
            self.commands.append(data["print"])
        elif "system" in data:
            self.commands.append({"_topic": "system", **data["system"]})

    async def _send_report(self, writer, report: dict) -> None:
        payload = json.dumps(report).encode("utf-8")
        writer.write(wire.build_publish(f"device/{self.serial}/report", payload))
        await writer.drain()
