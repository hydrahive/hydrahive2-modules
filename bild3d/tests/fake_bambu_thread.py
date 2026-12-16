"""Startet `FakeBambuDevice` in einem eigenen Thread mit eigenem Event-Loop, damit Testcode es wie einen
normalen (Thread-basierten) Fake-Server behandeln kann -- Aufrufe aus den Tests laufen mit `asyncio.run()` je
Aufruf (gleiches Muster wie `fake_comfyui.py`), der Server-Loop läuft parallel im Hintergrund weiter.
"""
from __future__ import annotations

import asyncio
import threading
from pathlib import Path

from fake_bambu import CertUnavailable, FakeBambuDevice


class FakeBambuThread:
    def __init__(self, *, serial: str = "FAKESN0001", access_code: str = "12345678") -> None:
        self.device = FakeBambuDevice(serial=serial, access_code=access_code)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None

    def start(self, cert_dir: Path) -> None:
        started = threading.Event()
        error: list[BaseException] = []

        def run_loop() -> None:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            self._loop = loop
            try:
                loop.run_until_complete(self.device.start(cert_dir))
            except BaseException as exc:                              # noqa: BLE001 - an den Haupt-Thread weitergeben
                error.append(exc)
            finally:
                started.set()
            if not error:
                loop.run_forever()

        self._thread = threading.Thread(target=run_loop, daemon=True)
        self._thread.start()
        started.wait(timeout=10)
        if error:
            raise error[0]

    def stop(self) -> None:
        if self._loop is None:
            return
        fut = asyncio.run_coroutine_threadsafe(self.device.stop(), self._loop)
        fut.result(timeout=5)
        self._loop.call_soon_threadsafe(self._loop.stop)
        if self._thread:
            self._thread.join(timeout=5)

    @property
    def serial(self) -> str:
        return self.device.serial

    @property
    def access_code(self) -> str:
        return self.device.access_code

    @property
    def mqtt_port(self) -> int:
        return self.device.mqtt_port

    @property
    def ftps_port(self) -> int:
        return self.device.ftps_port

    @property
    def tunnel_port(self) -> int:
        return self.device.tunnel_port

    @property
    def tunnel_server(self):
        return self.device.tunnel

    @property
    def mqtt_broker(self):
        return self.device.mqtt

    @property
    def ftps_server(self):
        return self.device.ftps


__all__ = ["FakeBambuThread", "CertUnavailable"]
