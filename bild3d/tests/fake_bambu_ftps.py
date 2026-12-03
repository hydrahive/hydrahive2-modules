"""Fake-FTPS-Seite des Bambu-Fake-Geräts: implizites TLS auf einem freien Port, genug vom Protokoll für
`ftplib.FTP_TLS.storbinary` (USER/PASS, TYPE, PBSZ/PROT, PASV, STOR). Kein echter Dateibaum -- Uploads landen
in `self.uploads` (Name -> Bytes) für die Prüfung im Test.
"""
from __future__ import annotations

import asyncio
import ssl
from pathlib import Path


class FakeFtpsServer:
    def __init__(self, *, access_code: str, cert_path: Path, key_path: Path) -> None:
        self.access_code = access_code
        self.cert_path, self.key_path = cert_path, key_path
        self.uploads: dict[str, bytes] = {}
        self.reject_auth = False
        self._server: asyncio.base_events.Server | None = None
        self.port = 0
        self._host = "127.0.0.1"

    def _ssl_context(self) -> ssl.SSLContext:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(self.cert_path), str(self.key_path))
        return ctx

    async def start(self, host: str = "127.0.0.1") -> int:
        self._host = host
        ctx = self._ssl_context()
        self._server = await asyncio.start_server(self._handle, host, 0, ssl=ctx)
        self.port = self._server.sockets[0].getsockname()[1]
        return self.port

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        async def send(line: str) -> None:
            writer.write((line + "\r\n").encode())
            await writer.drain()

        await send("220 fake bambu ftps")
        authed = False
        data_server: asyncio.base_events.Server | None = None
        data_queue: "asyncio.Queue[bytes]" = asyncio.Queue()
        pending_name: str | None = None
        try:
            while True:
                line = await reader.readline()
                if not line:
                    break
                cmd = line.decode(errors="replace").strip()
                verb, _, arg = cmd.partition(" ")
                verb = verb.upper()
                if verb == "USER":
                    await send("331 user ok, send password")
                elif verb == "PASS":
                    if arg == self.access_code and not self.reject_auth:
                        authed = True
                        await send("230 logged in")
                    else:
                        await send("530 incorrect password")
                elif not authed:
                    await send("530 not logged in")
                elif verb == "TYPE":
                    await send("200 type set")
                elif verb == "PBSZ":
                    await send("200 pbsz ok")
                elif verb == "PROT":
                    await send("200 prot ok")
                elif verb == "PASV":
                    data_server, port = await self._open_data_port(data_queue)
                    p1, p2 = port // 256, port % 256
                    await send(f"227 Entering Passive Mode (127,0,0,1,{p1},{p2})")
                elif verb == "STOR":
                    pending_name = arg.strip()
                    await send("150 opening data connection")
                    payload = await data_queue.get()
                    self.uploads[pending_name] = payload
                    if data_server is not None:
                        data_server.close()
                        await data_server.wait_closed()
                        data_server = None
                    await send("226 transfer complete")
                elif verb == "QUIT":
                    await send("221 bye")
                    break
                else:
                    await send("502 not implemented")
        finally:
            writer.close()

    async def _open_data_port(self, queue: "asyncio.Queue[bytes]") -> tuple[asyncio.base_events.Server, int]:
        ctx = self._ssl_context()

        async def on_data(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
            chunks = []
            while True:
                chunk = await reader.read(65536)
                if not chunk:
                    break
                chunks.append(chunk)
            await queue.put(b"".join(chunks))
            writer.close()

        server = await asyncio.start_server(on_data, self._host, 0, ssl=ctx)
        port = server.sockets[0].getsockname()[1]
        return server, port
