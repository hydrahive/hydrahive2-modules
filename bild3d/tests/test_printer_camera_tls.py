"""M1 (Review 780ba4a5) mit dem ECHTEN ffmpeg: ffmpeg pinnt das Druckerzertifikat selbst. Ein lokaler TLS-Server
spielt die Kamera und zeichnet auf, ob überhaupt Anwendungsdaten (die RTSP-Anfrage) bei ihm ankommen.
Richtiges Zertifikat + richtige Seriennummer -> Anfrage kommt an. Fremdes Zertifikat oder falscher Name -> ffmpeg
bricht im Handshake ab, beim Server kommt kein einziges Byte an (also auch kein Zugangscode)."""
from __future__ import annotations

import asyncio
import os
import shutil
import socket
import ssl
import threading

import pytest

from backend.errors import Bild3dError
from backend.printer import camera

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg nicht installiert")
SERIAL = "FAKESN0001"


def _cert(tmp_path, name: str, cn: str):
    from fake_bambu_cert import CertUnavailable, make_self_signed

    folder = tmp_path / name
    folder.mkdir()
    try:
        return make_self_signed(folder, common_name=cn)
    except CertUnavailable as exc:
        pytest.skip(f"kein Zertifikat erzeugbar: {exc}")


class FakeCamera:
    """TLS-Server auf 127.0.0.1; merkt sich die ersten Bytes nach dem Handshake und schließt dann."""

    def __init__(self, cert_path, key_path):
        self.ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.ctx.load_cert_chain(cert_path, key_path)
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.sock.settimeout(15)
        self.port = self.sock.getsockname()[1]
        self.received = b""
        self.handshake_ok = False
        self.thread = threading.Thread(target=self._serve, daemon=True)
        self.thread.start()

    def _serve(self):
        try:
            raw, _addr = self.sock.accept()
        except OSError:
            return
        raw.settimeout(10)
        try:
            with self.ctx.wrap_socket(raw, server_side=True) as conn:
                self.handshake_ok = True
                self.received = conn.recv(4096)
        except (OSError, ssl.SSLError):
            pass

    def close(self):
        self.thread.join(timeout=20)
        self.sock.close()


def _snap(monkeypatch, cam: FakeCamera, der: bytes, serial: str = SERIAL):
    async def pinned(ip, port, serial_, known):
        return "f" * 64, der

    monkeypatch.setattr(camera, "CAMERA_PORT", cam.port)
    monkeypatch.setattr(camera, "TIMEOUT_S", 10.0)
    monkeypatch.setattr(camera, "pin_certificate", pinned)
    with pytest.raises(Bild3dError) as err:                      # der Fake liefert nie ein Bild
        asyncio.run(camera.snapshot(host="127.0.0.1", serial=serial, password="Geheim42", known_fingerprint=None))
    cam.close()
    return err.value


def _der(cert_path) -> bytes:
    return ssl.PEM_cert_to_DER_cert(open(cert_path, encoding="ascii").read())


def test_richtiges_zertifikat_anfrage_kommt_an(tmp_path, monkeypatch):
    cert, key = _cert(tmp_path, "echt", SERIAL)
    cam = FakeCamera(cert, key)
    _snap(monkeypatch, cam, _der(cert))
    assert cam.handshake_ok
    assert cam.received.split(b" ", 1)[0] in (b"OPTIONS", b"DESCRIBE"), cam.received[:40]


def test_fremdes_zertifikat_bricht_vor_dem_senden_ab(tmp_path, monkeypatch):
    cert, key = _cert(tmp_path, "echt", SERIAL)
    other, _k = _cert(tmp_path, "fremd", SERIAL)                  # gleicher Name, anderer Schlüssel
    cam = FakeCamera(cert, key)
    err = _snap(monkeypatch, cam, _der(other))
    assert err.code == "bild3d_printer_camera_failed"
    assert cam.received == b"" and "Geheim42" not in err.text()


def test_falscher_name_bricht_vor_dem_senden_ab(tmp_path, monkeypatch):
    cert, key = _cert(tmp_path, "echt", SERIAL)
    cam = FakeCamera(cert, key)
    err = _snap(monkeypatch, cam, _der(cert), serial="ANDERESN99")
    assert err.code == "bild3d_printer_camera_failed"
    assert cam.received == b""


def test_keine_zertifikatsdatei_bleibt_liegen(tmp_path, monkeypatch):
    cert, key = _cert(tmp_path, "echt", SERIAL)
    monkeypatch.setattr(camera.tempfile, "tempdir", str(tmp_path / "tmp"))
    os.mkdir(tmp_path / "tmp")
    _snap(monkeypatch, FakeCamera(cert, key), _der(cert))
    assert os.listdir(tmp_path / "tmp") == []
