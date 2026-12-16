"""Fake-Bambu-Gerät für Tests: MQTT (TLS, Port frei wählbar statt 8883) + FTPS (implizites TLS, Port frei
wählbar statt 990) + Datei-Tunnel (TLS, statt 6000) auf 127.0.0.1, mit einem selbstsignierten Zertifikat (siehe `fake_bambu_cert.py`).

Fehlen `cryptography` UND `openssl`, wirft `start()` `fake_bambu_cert.CertUnavailable` -- Tests, die das
brauchen, überspringen dann mit `pytest.skip(str(exc))` (klare Meldung statt Fehlschlag).
"""
from __future__ import annotations

from pathlib import Path

from fake_bambu_cert import CertUnavailable, make_self_signed
from fake_bambu_ftps import FakeFtpsServer
from fake_bambu_mqtt import FakeMqttBroker
from fake_bambu_tunnel import FakeTunnelServer

__all__ = ["FakeBambuDevice", "CertUnavailable"]


class FakeBambuDevice:
    def __init__(self, *, serial: str = "FAKESN0001", access_code: str = "12345678") -> None:
        self.serial = serial
        self.access_code = access_code
        self.mqtt: FakeMqttBroker | None = None
        self.ftps: FakeFtpsServer | None = None
        self.tunnel: FakeTunnelServer | None = None
        self._cert_dir: Path | None = None

    async def start(self, cert_dir: Path) -> None:
        cert_path, key_path = make_self_signed(cert_dir, common_name=self.serial)
        self._cert_dir = cert_dir
        self.mqtt = FakeMqttBroker(serial=self.serial, access_code=self.access_code,
                                    cert_path=cert_path, key_path=key_path)
        self.ftps = FakeFtpsServer(access_code=self.access_code, cert_path=cert_path, key_path=key_path)
        self.tunnel = FakeTunnelServer(access_code=self.access_code, cert_path=cert_path, key_path=key_path)
        await self.mqtt.start()
        await self.ftps.start()
        await self.tunnel.start()

    async def stop(self) -> None:
        if self.mqtt:
            await self.mqtt.stop()
        if self.ftps:
            await self.ftps.stop()
        if self.tunnel:
            await self.tunnel.stop()

    @property
    def mqtt_port(self) -> int:
        return self.mqtt.port if self.mqtt else 0

    @property
    def ftps_port(self) -> int:
        return self.ftps.port if self.ftps else 0

    @property
    def tunnel_port(self) -> int:
        return self.tunnel.port if self.tunnel else 0
