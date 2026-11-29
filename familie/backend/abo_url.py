"""Adresse eines Abo-Kalenders prüfen und vereinheitlichen (beim Speichern).

`webcal://` und `webcals://` (so geben Apple und Google die Adresse oft an) werden zu `https://`. Erlaubt ist nur
`https://`, ohne Zugangsdaten in der Adresse, höchstens 2048 Zeichen, und der Host darf nicht intern sein
(`hydrahive.net.ssrf.validate_outbound_url`: Loopback, private Netze, Link-Local, Metadaten). Beim Abholen prüft
`safe_async_client` den Host noch einmal und pinnt die Verbindung (DNS-Rebinding).
"""
from __future__ import annotations

import urllib.parse

from fastapi import status
from hydrahive.api.middleware.errors import coded
from hydrahive.net.ssrf import validate_outbound_url

MAX_URL = 2048


def normalize_url(raw: str) -> str:
    text = (raw or "").strip()
    if not text or len(text) > MAX_URL:
        raise coded(status.HTTP_400_BAD_REQUEST, "url_invalid")
    lower = text.lower()
    for prefix in ("webcals://", "webcal://"):
        if lower.startswith(prefix):
            text = "https://" + text[len(prefix):]
            break
    try:
        parsed = urllib.parse.urlparse(text)
        parsed.port  # noqa: B018 - wirft bei ungültigem Port
    except ValueError:
        raise coded(status.HTTP_400_BAD_REQUEST, "url_invalid") from None
    if parsed.scheme.lower() != "https":
        raise coded(status.HTTP_400_BAD_REQUEST, "url_not_https")
    if not parsed.hostname or parsed.username or parsed.password:
        raise coded(status.HTTP_400_BAD_REQUEST, "url_invalid")
    if validate_outbound_url(text) is not None:          # intern/gesperrt (SSRF)
        raise coded(status.HTTP_400_BAD_REQUEST, "url_blocked")
    return text
