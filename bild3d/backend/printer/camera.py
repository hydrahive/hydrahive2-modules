"""Kamera-Standbild eines Bambu-Druckers per ffmpeg (RTSPS, Port 322, `/streaming/live/1`, am H3C gemessen).

Der Zugangscode steckt in der RTSPS-Adresse. Damit er nie in der Prozessliste (`ps`, `/proc/<pid>/cmdline`) steht,
bekommt ffmpeg die Adresse NICHT als Argument, sondern als ffconcat-Skript über stdin (`-f concat -i pipe:0`).
Die Umgebung des Kindprozesses ist auf `PASS_ENV` beschränkt. Fehlertexte von ffmpeg werden vor jeder Ausgabe
bereinigt (`scrub`): Code roh und URL-kodiert sowie jede `nutzer:passwort@`-Angabe werden ersetzt.

Vor dem Start von ffmpeg wird das TLS-Zertifikat auf Port 322 gegen den gemerkten Fingerprint geprüft (am H3C
ist es dasselbe Zertifikat wie auf 8883/990/6000, gemessen 16.12.2026). ffmpeg selbst prüft das Zertifikat nicht.
Weil zwischen dieser Prüfung und dem ffmpeg-Connect nur Millisekunden liegen und dieselbe gepinnte IP genutzt
wird, reicht das hier: Das Bild ist nur lesend, und ein Angreifer im LAN müsste genau dieses Fenster treffen.
Es wird nie dauerhaft gestreamt, nur ein Bild je Aufruf.
"""
from __future__ import annotations

import asyncio
import os
import re
import shutil
import urllib.parse

from ..errors import Bild3dError
from . import net_guard, tls_pin

CAMERA_PORT = 322
CAMERA_PATH = "/streaming/live/1"
TIMEOUT_S = 25.0
MAX_BYTES = 8 * 1024 * 1024
FFMPEG = shutil.which("ffmpeg") or "/usr/bin/ffmpeg"
PASS_ENV: tuple[str, ...] = ("PATH", "LANG", "LC_ALL")
_PROTOCOLS = "pipe,file,rtsp,rtsps,tcp,tls,udp,rtp,srtp,crypto"
_USERINFO = re.compile(r"([a-z][a-z0-9+.-]*://)[^/\s@'\"]*@", re.IGNORECASE)
_AUTH_HINTS = ("401", "unauthorized", "authorization failed")


def _env() -> dict:
    return {k: os.environ[k] for k in PASS_ENV if k in os.environ}


def scrub(text: str, secret: str) -> str:
    """Entfernt Zugangsdaten aus einem (ffmpeg-)Text: Code roh und URL-kodiert, jede `…://nutzer:pw@`-Angabe."""
    out = _USERINFO.sub(r"\1***@", text)
    if secret:
        for form in {secret, urllib.parse.quote(secret, safe=""), urllib.parse.quote(secret)}:
            out = out.replace(form, "***")
    return out


def _concat_script(ip: str, password: str) -> bytes:
    host = f"[{ip}]" if ":" in ip else ip
    url = f"rtsps://bblp:{urllib.parse.quote(password, safe='')}@{host}:{CAMERA_PORT}{CAMERA_PATH}"
    # ffconcat: einfache Anführungszeichen im Wert sind nach quote() nicht mehr möglich (%27).
    return (f"ffconcat version 1.0\nfile '{url}'\noption rtsp_transport tcp\n"
            f"option timeout {int(TIMEOUT_S * 1_000_000)}\n").encode("utf-8")


async def pin_certificate(ip: str, port: int, serial: str, known: str | None) -> str:
    """TLS-Handshake auf dem Kamera-Port und Fingerprint-Prüfung wie bei MQTT (`tls_pin.check_or_pin`)."""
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
        return tls_pin.check_or_pin(known, der)
    finally:
        writer.close()


def _first_error_line(stderr: bytes, password: str) -> str:
    lines = [ln.strip() for ln in stderr.decode("utf-8", errors="replace").splitlines() if ln.strip()]
    return scrub(lines[-1], password)[:200] if lines else ""


async def snapshot(*, host: str, serial: str, password: str, known_fingerprint: str | None) -> tuple[bytes, str]:
    """Holt genau ein JPEG-Standbild. Gibt (JPEG-Bytes, Zertifikat-Fingerprint) zurück."""
    ip = net_guard.resolve_private_ip(host)
    fingerprint = await pin_certificate(ip, CAMERA_PORT, serial, known_fingerprint)
    if not os.path.isfile(FFMPEG) or not os.access(FFMPEG, os.X_OK):
        raise Bild3dError("bild3d_printer_ffmpeg_missing")
    argv = [FFMPEG, "-hide_banner", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-protocol_whitelist", _PROTOCOLS, "-i", "pipe:0",
            "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"]
    proc = await asyncio.create_subprocess_exec(
        *argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        env=_env(), start_new_session=True)
    try:
        out, err = await asyncio.wait_for(proc.communicate(_concat_script(ip, password)), timeout=TIMEOUT_S)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise Bild3dError("bild3d_printer_camera_failed", "keine Antwort in der vorgesehenen Zeit") from None
    if proc.returncode != 0:
        line = _first_error_line(err, password)
        if any(h in line.lower() for h in _AUTH_HINTS):
            raise Bild3dError("bild3d_printer_auth_failed", "Kamera")
        raise Bild3dError("bild3d_printer_camera_failed", line or f"ffmpeg-Code {proc.returncode}")
    if not out.startswith(b"\xff\xd8") or len(out) > MAX_BYTES:
        raise Bild3dError("bild3d_printer_camera_failed", "kein gültiges JPEG erhalten")
    return out, fingerprint
