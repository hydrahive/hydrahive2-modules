"""Kamera-Standbild eines Bambu-Druckers per ffmpeg (RTSPS, Port 322, `/streaming/live/1`, am H3C gemessen).

Der Zugangscode steckt in der RTSPS-Adresse. Damit er nie in der Prozessliste (`ps`, `/proc/<pid>/cmdline`) steht,
bekommt ffmpeg die Adresse NICHT als Argument, sondern als ffconcat-Skript über stdin (`-f concat -i pipe:0`).
Die Umgebung des Kindprozesses ist auf `PASS_ENV` beschränkt. Fehlertexte von ffmpeg werden vor jeder Ausgabe
bereinigt (`scrub`): Code roh und URL-kodiert sowie jede `nutzer:passwort@`-Angabe werden ersetzt.

Zertifikat (TOFU wie bei MQTT): Vorab wird das Zertifikat auf Port 322 gegen den gemerkten Fingerprint geprüft
(am H3C dasselbe Zertifikat wie auf 8883/990/6000, gemessen 16.12.2026). Zusätzlich pinnt **ffmpeg selbst** genau
dieses Blattzertifikat: `tls_verify 1` + `ca_file <Zertifikat im PEM-Format>` + `verifyhost <Seriennummer>`
(CN = Seriennummer) im ffconcat-Skript. Ein anderes Zertifikat oder ein anderer Name lässt ffmpeg vor dem Senden
der Zugangsdaten abbrechen – es gibt kein Zeitfenster zwischen Prüfung und Verbindung (TOCTOU) mehr, in dem der
Code abfließen könnte (am echten H3C geprüft, 16.12.2026). Die Zertifikatsdatei liegt in einem privaten
Temp-Ordner (`mkdtemp`, 0700; Datei 0600, `O_EXCL`) und wird nach ffmpeg gelöscht.

Je Drucker (Seriennummer) läuft höchstens ein Abruf gleichzeitig (`asyncio.Lock`), die Kamera erlaubt meist nur
einen RTSP-Client. Es wird nie dauerhaft gestreamt, nur ein Bild je Aufruf.

`MAX_BYTES` (8 MB) ist eine bewusste Annahme-Grenze, kein Lese-Limit: Die Quelle ist der gepinnte Drucker und
ffmpeg schreibt mit `-frames:v 1` genau ein JPEG; `communicate()` liest es daher vollständig ein.
"""
from __future__ import annotations

import asyncio
import os
import re
import shutil
import ssl
import tempfile
import urllib.parse
import weakref

from ..errors import Bild3dError
from . import net_guard, tls_pin

CAMERA_PORT = 322
CAMERA_PATH = "/streaming/live/1"
TIMEOUT_S = 25.0
MAX_BYTES = 8 * 1024 * 1024
FFMPEG = shutil.which("ffmpeg") or "/usr/bin/ffmpeg"
PASS_ENV: tuple[str, ...] = ("PATH", "LANG", "LC_ALL")
# Ohne `file`: das Skript kommt über `pipe`, lokale Dateien als Quelle braucht ffmpeg nicht (live geprüft 16.12.2026).
_PROTOCOLS = "pipe,rtsp,rtsps,tcp,tls,udp,rtp,srtp,crypto"
CERT_NAME = "printer-cert.crt"
_USERINFO = re.compile(r"([a-z][a-z0-9+.-]*://)[^/\s@'\"]*@", re.IGNORECASE)
_AUTH_HINTS = ("401", "unauthorized", "authorization failed")
#: Je Event-Loop und Seriennummer ein Lock (ein asyncio.Lock gehört zu genau einer Loop).
_LOCKS: weakref.WeakKeyDictionary = weakref.WeakKeyDictionary()


def _lock_for(serial: str) -> asyncio.Lock:
    per_loop = _LOCKS.setdefault(asyncio.get_running_loop(), {})
    return per_loop.setdefault(serial, asyncio.Lock())


def _env() -> dict:
    return {k: os.environ[k] for k in PASS_ENV if k in os.environ}


def scrub(text: str, secret: str) -> str:
    """Entfernt Zugangsdaten aus einem (ffmpeg-)Text: Code roh und URL-kodiert, jede `…://nutzer:pw@`-Angabe."""
    out = _USERINFO.sub(r"\1***@", text)
    if secret:
        for form in {secret, urllib.parse.quote(secret, safe=""), urllib.parse.quote(secret)}:
            out = out.replace(form, "***")
    return out


def _quoted(value: str) -> str:
    """Wert für ffconcat in einfachen Anführungszeichen; Zeichen, die das Skript brechen könnten, sind verboten."""
    if not value or any(c in value for c in "'\\\n\r\0"):
        raise Bild3dError("bild3d_printer_bad_input", "unzulässiger Wert im Kamera-Skript")
    return f"'{value}'"


def _concat_script(ip: str, password: str, serial: str, ca_file: str) -> bytes:
    host = f"[{ip}]" if ":" in ip else ip
    url = f"rtsps://bblp:{urllib.parse.quote(password, safe='')}@{host}:{CAMERA_PORT}{CAMERA_PATH}"
    # ffconcat: einfache Anführungszeichen im Wert sind nach quote() nicht mehr möglich (%27).
    return (f"ffconcat version 1.0\nfile {_quoted(url)}\noption rtsp_transport tcp\n"
            f"option timeout {int(TIMEOUT_S * 1_000_000)}\n"
            f"option tls_verify 1\noption ca_file {_quoted(ca_file)}\noption verifyhost {_quoted(serial)}\n"
            ).encode("utf-8")


async def pin_certificate(ip: str, port: int, serial: str, known: str | None) -> tuple[str, bytes]:
    """TLS-Handshake auf dem Kamera-Port und Fingerprint-Prüfung wie bei MQTT (`tls_pin.check_or_pin`).

    Gibt (Fingerprint, DER-Zertifikat) zurück; das DER wird ffmpeg als einzige vertraute Stelle mitgegeben."""
    try:
        _reader, writer = await asyncio.wait_for(
            asyncio.open_connection(ip, port, ssl=tls_pin.unverified_context(), server_hostname=serial or None),
            timeout=10.0)
    except (OSError, asyncio.TimeoutError) as exc:
        raise Bild3dError("bild3d_printer_unreachable", f"Kamera: {type(exc).__name__}") from None
    try:
        ssl_obj = writer.get_extra_info("ssl_object")
        der = ssl_obj.getpeercert(binary_form=True) if ssl_obj else None
        if not der:
            raise Bild3dError("bild3d_printer_protocol_error", "kein Zertifikat von der Kamera")
        return tls_pin.check_or_pin(known, der), der
    finally:
        writer.close()


def write_cert(folder: str, der: bytes) -> str:
    """Gepinntes Blattzertifikat als PEM exklusiv anlegen (0600, `O_EXCL|O_NOFOLLOW`)."""
    path = os.path.join(folder, CERT_NAME)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as handle:
        handle.write(ssl.DER_cert_to_PEM_cert(der))
    return path


def _last_error_line(stderr: bytes, password: str) -> str:
    lines = [ln.strip() for ln in stderr.decode("utf-8", errors="replace").splitlines() if ln.strip()]
    return scrub(lines[-1], password)[:200] if lines else ""


async def _run_ffmpeg(script: bytes, password: str) -> bytes:
    argv = [FFMPEG, "-hide_banner", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-protocol_whitelist", _PROTOCOLS, "-i", "pipe:0",
            "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"]
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=_env(), start_new_session=True)
    except OSError as exc:
        raise Bild3dError("bild3d_printer_camera_failed", f"ffmpeg nicht startbar: {type(exc).__name__}") from None
    try:
        out, err = await asyncio.wait_for(proc.communicate(script), timeout=TIMEOUT_S)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise Bild3dError("bild3d_printer_camera_failed", "keine Antwort in der vorgesehenen Zeit") from None
    if proc.returncode != 0:
        line = _last_error_line(err, password)
        if any(h in line.lower() for h in _AUTH_HINTS):
            raise Bild3dError("bild3d_printer_auth_failed", "Kamera")
        raise Bild3dError("bild3d_printer_camera_failed", line or f"ffmpeg-Code {proc.returncode}")
    return out


async def snapshot(*, host: str, serial: str, password: str, known_fingerprint: str | None) -> tuple[bytes, str]:
    """Holt genau ein JPEG-Standbild. Gibt (JPEG-Bytes, Zertifikat-Fingerprint) zurück."""
    ip = net_guard.resolve_private_ip(host)
    lock = _lock_for(serial)
    try:
        await asyncio.wait_for(lock.acquire(), timeout=TIMEOUT_S)
    except asyncio.TimeoutError:
        raise Bild3dError("bild3d_printer_camera_failed", "Kamera ist gerade belegt") from None
    try:
        fingerprint, der = await pin_certificate(ip, CAMERA_PORT, serial, known_fingerprint)
        if not os.path.isfile(FFMPEG) or not os.access(FFMPEG, os.X_OK):
            raise Bild3dError("bild3d_printer_ffmpeg_missing")
        folder = tempfile.mkdtemp(prefix="bild3d-cam-")          # 0700, nur für diesen Abruf
        try:
            out = await _run_ffmpeg(_concat_script(ip, password, serial, write_cert(folder, der)), password)
        finally:
            shutil.rmtree(folder, ignore_errors=True)
    finally:
        lock.release()
    if not out.startswith(b"\xff\xd8") or len(out) > MAX_BYTES:
        raise Bild3dError("bild3d_printer_camera_failed", "kein gültiges JPEG erhalten")
    return out, fingerprint
