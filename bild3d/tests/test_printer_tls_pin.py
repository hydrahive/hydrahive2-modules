"""TOFU-Zertifikatsprüfung: erster Kontakt merkt sich den Fingerprint, jede Abweichung danach ist ein Fehler."""
from __future__ import annotations

import pytest

from backend.errors import Bild3dError
from backend.printer import tls_pin


def test_erster_kontakt_liefert_fingerprint():
    fp = tls_pin.check_or_pin(None, b"irgendein-zertifikat-inhalt")
    assert len(fp) == 64        # sha256 hex


def test_gleiches_zertifikat_passt():
    fp = tls_pin.check_or_pin(None, b"zertifikat-a")
    assert tls_pin.check_or_pin(fp, b"zertifikat-a") == fp


def test_abweichendes_zertifikat_ist_ein_fehler_kein_stilles_weiter():
    fp = tls_pin.check_or_pin(None, b"zertifikat-a")
    with pytest.raises(Bild3dError) as err:
        tls_pin.check_or_pin(fp, b"zertifikat-b-ausgetauscht")
    assert err.value.code == "bild3d_printer_cert_mismatch"
