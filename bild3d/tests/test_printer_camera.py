"""Kamera-Standbild (`printer/camera.py`): ffmpeg bekommt die RTSPS-Adresse samt Zugangscode NUR über stdin
(ffconcat), nie in argv; Fehlertexte von ffmpeg kommen bereinigt (ohne Code) zurück; Zertifikat wird vorher gegen
den gemerkten Fingerprint geprüft; Host nur im privaten Netz. ffmpeg wird durch ein kleines Python-Skript ersetzt."""
from __future__ import annotations

import asyncio
import json
import os
import sys

import pytest

from backend.errors import Bild3dError
from backend.printer import camera

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64 + b"\xff\xd9"
CODE = "Ab'c d%9!"                    # Sonderzeichen: muss in der URL kodiert und im Fehlertext entfernt sein


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def fake_ffmpeg(tmp_path, monkeypatch):
    """Ersetzt ffmpeg; Verhalten über die Umgebung FAKE_MODE: ok | fail | auth | junk | slow."""
    log = tmp_path / "ffmpeg-call.json"
    script = tmp_path / "ffmpeg"
    script.write_text(f"""#!{sys.executable}
import json, os, sys, time
data = sys.stdin.buffer.read().decode()
json.dump({{"argv": sys.argv, "stdin": data}}, open({str(log)!r}, "w"))
mode = os.environ.get("FAKE_MODE", "ok")
url = [l for l in data.splitlines() if l.startswith("file ")][0]
if mode == "ok":
    sys.stdout.buffer.write({JPEG!r}); sys.exit(0)
if mode == "fail":
    sys.stderr.write("[rtsp] method DESCRIBE failed: " + url + " Connection refused\\n"); sys.exit(1)
if mode == "auth":
    sys.stderr.write(url + ": Server returned 401 Unauthorized (authorization failed)\\n"); sys.exit(1)
if mode == "junk":
    sys.stdout.write("kein bild"); sys.exit(0)
if mode == "slow":
    time.sleep(30)
""", encoding="utf-8")
    script.chmod(0o755)
    monkeypatch.setattr(camera, "FFMPEG", str(script))
    monkeypatch.setattr(camera, "pin_certificate", _no_pin)
    monkeypatch.setattr(camera, "PASS_ENV", camera.PASS_ENV + ("FAKE_MODE",))
    monkeypatch.setenv("FAKE_MODE", "ok")
    return log


async def _no_pin(ip, port, serial, known):
    return known or "f" * 64


def test_standbild_code_nur_ueber_stdin(fake_ffmpeg):
    data, fp = run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert data == JPEG and fp == "f" * 64
    call = json.loads(fake_ffmpeg.read_text())
    assert not any(CODE in a or "Ab%27c" in a for a in call["argv"])           # nie in der Prozessliste
    assert "pipe:0" in call["argv"] and "concat" in call["argv"]
    assert "file 'rtsps://bblp:Ab%27c%20d%259%21@192.168.1.50:322/streaming/live/1'" in call["stdin"]
    assert "option rtsp_transport tcp" in call["stdin"]


def test_fehlertext_ohne_code(fake_ffmpeg, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "fail")
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_camera_failed"
    text = err.value.text()
    assert "Connection refused" in text
    for leak in (CODE, "Ab%27c", "bblp:"):
        assert leak not in text


def test_abgelehnter_code_wird_auth_failed(fake_ffmpeg, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "auth")
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_auth_failed"
    assert "Ab%27c" not in err.value.text()


def test_kein_jpeg_ist_fehler(fake_ffmpeg, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "junk")
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_camera_failed"


def test_zeitlimit_beendet_ffmpeg(fake_ffmpeg, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "slow")
    monkeypatch.setattr(camera, "TIMEOUT_S", 0.5)
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_camera_failed" and "Zeit" in err.value.text()


def test_fehlendes_ffmpeg(monkeypatch):
    monkeypatch.setattr(camera, "FFMPEG", "/nicht/da/ffmpeg")
    monkeypatch.setattr(camera, "pin_certificate", _no_pin)
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_ffmpeg_missing"


def test_oeffentlicher_host_wird_abgelehnt(fake_ffmpeg):
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="8.8.8.8", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_host_not_private"
    assert not fake_ffmpeg.exists()                                          # ffmpeg nie gestartet


def test_scrub_entfernt_code_in_allen_formen():
    text = "rtsps://bblp:Ab%27c%20d%259%21@10.0.0.2:322/x und Ab'c d%9! sowie rtsp://u:p@h/"
    out = camera.scrub(text, CODE)
    assert CODE not in out and "Ab%27c" not in out and "u:p@" not in out
    assert "rtsps://***@10.0.0.2:322/x" in out


def test_zertifikat_wird_gegen_fingerprint_geprueft(bambu_device):
    """Echte TLS-Prüfung gegen das Fake-Gerät: erster Kontakt pinnt, falscher Fingerprint ist ein Fehler."""
    fp = run(camera.pin_certificate("127.0.0.1", bambu_device.mqtt_port, bambu_device.serial, None))
    assert len(fp) == 64
    assert run(camera.pin_certificate("127.0.0.1", bambu_device.mqtt_port, bambu_device.serial, fp)) == fp
    with pytest.raises(Bild3dError) as err:
        run(camera.pin_certificate("127.0.0.1", bambu_device.mqtt_port, bambu_device.serial, "0" * 64))
    assert err.value.code == "bild3d_printer_cert_mismatch"


def test_cert_mismatch_startet_kein_ffmpeg(fake_ffmpeg, monkeypatch):
    async def mismatch(ip, port, serial, known):
        raise Bild3dError("bild3d_printer_cert_mismatch")

    monkeypatch.setattr(camera, "pin_certificate", mismatch)
    with pytest.raises(Bild3dError):
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint="a" * 64))
    assert not fake_ffmpeg.exists()


def test_keine_umgebung_mit_code(fake_ffmpeg, monkeypatch):
    """ffmpeg bekommt eine kleine, feste Umgebung (kein Erben von Geheimnissen des Servers)."""
    monkeypatch.setenv("HH_SECRET_KEY_TEST_LEAK", "sollte-nicht-ankommen")
    run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    env = camera._env()
    assert "HH_SECRET_KEY_TEST_LEAK" not in env and set(env) <= set(camera.PASS_ENV)
    assert os.environ.get("FAKE_MODE") == "ok"
