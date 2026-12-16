"""Fake-Datei-Tunnel :6000 des Bambu-Fake-Geräts (TLS, freier Port): Login, StartStreamEx, Dateiliste (cmdtype 1),
Upload (cmdtype 5, Init -> Stücke ohne Zwischenantwort -> Schlussantwort mit MD5-Prüfung), Fähigkeiten (7).

Verhalten wie am echten H3C gemessen (16.12.2026): falscher Code -> Antwort ungleich 0; `chunk_size` in KiB;
Push-Rahmen fremder Sequenz dürfen zwischen den Antworten liegen (`noise_frames`). Uploads landen in `self.files`.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import ssl
import struct
from pathlib import Path

HEADER = struct.Struct("<III4x")
MAGIC_LOGIN, MAGIC_CTRL = 0x0101013F, 0x0102013F


class FakeTunnelServer:
    def __init__(self, *, access_code: str, cert_path: Path, key_path: Path) -> None:
        self.access_code = access_code
        self.cert_path, self.key_path = cert_path, key_path
        self.files: dict[str, bytes] = {"Tills_eigenes.gcode.3mf": b"alt"}
        self.chunk_kib = 1                 # klein, damit Tests mehrere Stücke erzeugen
        self.noise_frames = 1              # fremde Rahmen vor jeder Antwort
        self.fail_upload_result: int | None = None
        self.requests: list[dict] = []
        self._server = None
        self.port = 0

    async def start(self, host: str = "127.0.0.1") -> int:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(self.cert_path), str(self.key_path))
        self._server = await asyncio.start_server(self._handle, host, 0, ssl=ctx)
        self.port = self._server.sockets[0].getsockname()[1]
        return self.port

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()

    async def _handle(self, reader, writer) -> None:
        try:
            await self._session(reader, writer)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            writer.close()

    @staticmethod
    async def _read(reader) -> tuple[int, bytes]:
        length, magic, _seq = HEADER.unpack(await reader.readexactly(HEADER.size))
        return magic, (await reader.readexactly(length) if length else b"")

    async def _send(self, writer, magic: int, payload: bytes) -> None:
        writer.write(HEADER.pack(len(payload), magic, 7) + payload)
        await writer.drain()

    async def _reply(self, writer, obj: dict) -> None:
        for _ in range(self.noise_frames):
            await self._send(writer, MAGIC_CTRL, json.dumps({"cmdtype": 4294967295, "result": 2,
                                                             "sequence": 4294967295}).encode())
        await self._send(writer, MAGIC_CTRL, json.dumps(obj).encode())

    async def _session(self, reader, writer) -> None:
        magic, payload = await self._read(reader)
        if magic != MAGIC_LOGIN or len(payload) != 16:
            return
        user, code = payload[:8].rstrip(b"\0"), payload[8:].rstrip(b"\0")
        if user != b"bblp" or code != self.access_code.encode()[:8]:
            await self._send(writer, MAGIC_LOGIN, b"\x01\x00\x00\x00")
            return
        await self._send(writer, MAGIC_LOGIN, b"\0\0\0\0")
        _m, payload = await self._read(reader)
        await self._send(writer, MAGIC_CTRL, json.dumps({"mtype": 12291, "sequence": 0, "result": 0,
                                                         "reply": {}}).encode())
        upload: dict | None = None
        while True:
            _m, payload = await self._read(reader)
            head, _, body = payload.partition(b"\n\n")
            msg = json.loads(head)
            self.requests.append(msg)
            seq, cmd, req = msg.get("sequence"), msg.get("cmdtype"), msg.get("req") or {}
            if cmd == 7:
                await self._reply(writer, {"cmdtype": 7, "sequence": seq, "result": 0, "reply": {
                    "storage": ["emmc", "udisk"], "upload_storage": ["emmc", "udisk"]}})
            elif cmd == 1:
                lst = [{"name": n, "path": f"/userdata/model/history/{n}", "size": len(b), "time": 1}
                       for n, b in self.files.items()]
                await self._reply(writer, {"cmdtype": 1, "sequence": seq, "result": 0, "reply": {"file_lists": lst}})
            elif cmd == 5 and "total" in req:
                upload = {"name": req["path"], "total": req["total"], "data": bytearray(), "seq": seq}
                await self._reply(writer, {"cmdtype": 5, "sequence": seq, "result": 1,
                                           "reply": {"chunk_size": self.chunk_kib, "offset": 0}})
            elif cmd == 5 and upload is not None:
                upload["data"] += body
                if "file_md5" in req:
                    ok = (hashlib.md5(bytes(upload["data"])).hexdigest() == req["file_md5"]
                          and len(upload["data"]) == upload["total"])
                    result = self.fail_upload_result if self.fail_upload_result is not None else (0 if ok else 3)
                    if result == 0:
                        self.files[upload["name"]] = bytes(upload["data"])
                    await self._reply(writer, {"cmdtype": 5, "sequence": upload["seq"], "result": result})
                    upload = None
            else:
                await self._reply(writer, {"cmdtype": cmd, "sequence": seq, "result": 2})
