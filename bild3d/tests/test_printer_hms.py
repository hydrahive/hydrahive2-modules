"""HMS-/print_error-Texte (deutsch, Quelle ha-bambulab MIT): Code-Bildung wie pybambu, H3C-Text vor allgemeinem."""
from __future__ import annotations

from backend.printer import hms


def test_print_error_code_und_abbruchtext():
    assert hms.print_error_code(50348044) == "0300_400C"
    assert hms.CANCELLED_ERROR == 50348044
    assert hms.print_error_text(50348044, "H3C") == "Die Aufgabe wurde abgebrochen."


def test_modellspezifischer_text_vor_allgemeinem():
    assert hms.print_error_text(0x03004009, "H3C") == "Referenzfahrt der XY-Achse fehlgeschlagen."
    assert hms.print_error_text(0x03004009, "X1C") == "Homing der XY-Achse fehlgeschlagen."


def test_hms_code_und_text():
    assert hms.hms_code(50331904, 65543) == "0300_0100_0001_0007"
    assert "Heizbett" in hms.hms_text(50331904, 65543)
    assert hms.hms_severity(65543) == "fatal"


def test_unbekannt_und_null_ohne_text():
    assert hms.print_error_text(0) is None
    assert hms.print_error_text(0x7FFF7FFF) is None
    assert hms.hms_text(1, 1) is None
