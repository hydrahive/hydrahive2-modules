"""Selbstsigniertes Zertifikat für das Fake-Bambu-Gerät -- nur für Tests, nie eingecheckt (wird je Testlauf
in einem Temp-Verzeichnis erzeugt). Nutzt `cryptography` (im Server-venv vorhanden); fehlt es, versuchen wir
`openssl` als Fallback; fehlt auch das, überspringt der Test mit einer klaren Meldung (siehe `conftest.py`-
artige Nutzung in `fake_bambu.py`).
"""
from __future__ import annotations

import datetime
import subprocess
from pathlib import Path


class CertUnavailable(Exception):
    """Weder `cryptography` noch `openssl` sind verfügbar -- Tests, die das Fake-Gerät brauchen, überspringen."""


def _with_cryptography(cert_path: Path, key_path: Path, common_name: str) -> None:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject).issuer_name(issuer).public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(hours=1))
        .sign(key, hashes.SHA256())
    )
    key_path.write_bytes(key.private_bytes(
        encoding=serialization.Encoding.PEM, format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption()))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))


def _with_openssl(cert_path: Path, key_path: Path, common_name: str) -> None:
    cmd = ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-days", "1", "-nodes",
           "-keyout", str(key_path), "-out", str(cert_path), "-subj", f"/CN={common_name}"]
    result = subprocess.run(cmd, capture_output=True, timeout=20)
    if result.returncode != 0:
        raise CertUnavailable(result.stderr.decode(errors="replace")[:200])


def make_self_signed(directory: Path, common_name: str = "FAKE-SN-0001") -> tuple[Path, Path]:
    """Erzeugt (cert_path, key_path) im `directory`. Wirft `CertUnavailable`, wenn nichts verfügbar ist."""
    cert_path, key_path = directory / "fake_bambu_cert.pem", directory / "fake_bambu_key.pem"
    try:
        _with_cryptography(cert_path, key_path, common_name)
        return cert_path, key_path
    except ImportError:
        pass
    try:
        _with_openssl(cert_path, key_path, common_name)
    except (OSError, FileNotFoundError) as exc:
        raise CertUnavailable(f"openssl nicht gefunden: {exc}") from exc
    return cert_path, key_path
