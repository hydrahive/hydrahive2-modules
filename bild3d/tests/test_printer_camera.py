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
ca = [l.split("'")[1] for l in data.splitlines() if l.startswith("option ca_file ")]
info = {{}}
if ca and os.path.exists(ca[0]):
    st = os.stat(ca[0]); dst = os.stat(os.path.dirname(ca[0]))
    info = {{"mode": oct(st.st_mode & 0o777), "dir_mode": oct(dst.st_mode & 0o777), "pem": open(ca[0]).read()}}
json.dump({{"argv": sys.argv, "stdin": data, "ca": info}}, open({str(log)!r}, "w"))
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


DER = b"0\x82\x01\x00" + b"\x01" * 40                      # Platzhalter-DER: nur Inhalt der PEM-Datei wird geprüft


async def _no_pin(ip, port, serial, known):
    return known or "f" * 64, DER


def test_standbild_code_nur_ueber_stdin(fake_ffmpeg):
    data, fp = run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert data == JPEG and fp == "f" * 64
    call = json.loads(fake_ffmpeg.read_text())
    assert not any(CODE in a or "Ab%27c" in a for a in call["argv"])           # nie in der Prozessliste
    assert "pipe:0" in call["argv"] and "concat" in call["argv"]
    assert "file 'rtsps://bblp:Ab%27c%20d%259%21@192.168.1.50:322/streaming/live/1'" in call["stdin"]
    assert "option rtsp_transport tcp" in call["stdin"]


def test_ffmpeg_pinnt_zertifikat_selbst(fake_ffmpeg):
    """M1: ffmpeg prüft das Zertifikat selbst (tls_verify + ca_file = gepinntes Blatt + verifyhost = Seriennummer);
    die Zertifikatsdatei liegt privat (Ordner 0700, Datei 0600) und ist nach dem Abruf weg."""
    import ssl
    run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    call = json.loads(fake_ffmpeg.read_text())
    lines = call["stdin"].splitlines()
    assert "option tls_verify 1" in lines and "option verifyhost 'SN1'" in lines
    ca_line = [ln for ln in lines if ln.startswith("option ca_file ")][0]
    ca_path = ca_line.split("'")[1]
    assert call["ca"]["mode"] == "0o600" and call["ca"]["dir_mode"] == "0o700"
    assert call["ca"]["pem"] == ssl.DER_cert_to_PEM_cert(DER)
    assert not os.path.exists(ca_path) and not os.path.exists(os.path.dirname(ca_path))


def test_zertifikatsdatei_auch_bei_fehler_weg(fake_ffmpeg, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "fail")
    with pytest.raises(Bild3dError):
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    ca_line = [ln for ln in json.loads(fake_ffmpeg.read_text())["stdin"].splitlines() if "ca_file" in ln][0]
    assert not os.path.exists(os.path.dirname(ca_line.split("'")[1]))


def test_whitelist_ohne_file(fake_ffmpeg):
    run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    argv = json.loads(fake_ffmpeg.read_text())["argv"]
    protocols = argv[argv.index("-protocol_whitelist") + 1].split(",")
    assert "file" not in protocols and "pipe" in protocols and "rtsps" in protocols


def test_ffmpeg_nicht_startbar_ist_camera_failed(fake_ffmpeg, monkeypatch):
    async def boom(*a, **kw):
        raise PermissionError("nope")

    monkeypatch.setattr(camera.asyncio, "create_subprocess_exec", boom)
    with pytest.raises(Bild3dError) as err:
        run(camera.snapshot(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None))
    assert err.value.code == "bild3d_printer_camera_failed"


def test_letzte_fehlerzeile_wird_gemeldet():
    err = b"erste Zeile\n\nrtsps://bblp:geheim@1.2.3.4/x: I/O error\n"
    assert camera._last_error_line(err, "geheim") == "rtsps://***@1.2.3.4/x: I/O error"


def test_kamera_abrufe_je_drucker_nacheinander(fake_ffmpeg, monkeypatch):
    """Zwei gleichzeitige Abrufe für denselben Drucker laufen nacheinander (Kamera erlaubt einen RTSP-Client)."""
    active, peak = 0, 0
    real = camera._run_ffmpeg

    async def counting(script, password):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        try:
            await asyncio.sleep(0.05)
            return await real(script, password)
        finally:
            active -= 1

    monkeypatch.setattr(camera, "_run_ffmpeg", counting)

    async def both():
        kw = dict(host="192.168.1.50", serial="SN1", password=CODE, known_fingerprint=None)
        return await asyncio.gather(camera.snapshot(**kw), camera.snapshot(**kw))

    results = run(both())
    assert peak == 1 and all(data == JPEG for data, _fp in results)


def test_unzulaessige_seriennummer_im_skript():
    with pytest.raises(Bild3dError) as err:
        camera._concat_script("192.168.1.50", "x", "SN'1", "/tmp/a.crt")
    assert err.value.code == "bild3d_printer_bad_input"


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
    fp, der = run(camera.pin_certificate("127.0.0.1", bambu_device.mqtt_port, bambu_device.serial, None))
    assert len(fp) == 64 and der[:1] == b"0"
    assert run(camera.pin_certificate("127.0.0.1", bambu_device.mqtt_port, bambu_device.serial, fp))[0] == fp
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
