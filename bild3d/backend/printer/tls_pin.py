"""TLS-Zertifikat eines Druckers merken (TOFU) und bei jeder Verbindung prüfen.

Bambu-Drucker haben ein selbstsigniertes Zertifikat (OpenBambuAPI `tls.md`): eine normale CA-Prüfung schlägt
fehl. Wir vertrauen beim ERSTEN Kontakt dem Fingerprint (SHA-256 des DER-Zertifikats) und lehnen danach jede
Abweichung als Fehler ab -- kein stilles Weiterverbinden. Der Fingerprint liegt in `module_bild3d_printers.
cert_fingerprint` (kein Geheimnis, daher in der normalen Tabelle statt im Credential-Store).
"""
from __future__ import annotations

import hashlib
import ssl

from ..errors import Bild3dError


def fingerprint_of(der_cert: bytes) -> str:
    return hashlib.sha256(der_cert).hexdigest()


def unverified_context() -> ssl.SSLContext:
    """TLS-Kontext ohne CA-Prüfung (das selbstsignierte Bambu-Zertifikat hat keine vertraute CA) -- die
    eigentliche Prüfung macht `check_or_pin` über den Fingerprint, nicht die SSL-Bibliothek."""
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def check_or_pin(known_fingerprint: str | None, der_cert: bytes) -> str:
    """Erster Kontakt: Fingerprint zurückgeben (vom Aufrufer zu speichern). Danach: Abweichung -> Fehler.

    Gibt den (ggf. neuen) Fingerprint zurück, wenn er passt oder noch keiner bekannt war.
    """
    seen = fingerprint_of(der_cert)
    if known_fingerprint and seen != known_fingerprint:
        raise Bild3dError("bild3d_printer_cert_mismatch")
    return seen
