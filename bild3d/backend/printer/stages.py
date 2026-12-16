"""Druckphase `stg_cur` als deutscher Text (Zieldokument `drucker-3d.md` §9 L7, D5).

Herkunft der Kennungen: ha-bambulab (greghesp/ha-bambulab, MIT) `pybambu/const.py` `CURRENT_STAGE_IDS` –
nur die Zahl-zu-Bedeutung-Zuordnung übernommen, Texte auf Deutsch übersetzt (Vorlage `_work/bambu/h3c/stages.json`,
am echten H3C am 16.12.2026 benutzt; 39 = Düsen-Versatz kalibrieren, bei Mehrfarb-Drucken ~5–15 min).
`-1` (X1/H3C) und `255` (P1) heißen „keine Phase“ (Leerlauf) → `None`, ebenso unbekannte Kennungen.
"""
from __future__ import annotations

IDLE_IDS = (-1, 255)

STAGES_DE: dict[int, str] = {
    0: "Druckt",
    1: "Bett nivellieren",
    2: "Heizbett vorheizen",
    3: "Vibrationsausgleich (XY)",
    4: "Filament wechseln",
    5: "Pause (M400)",
    6: "Pause: Filament zu Ende",
    7: "Düse heizen",
    8: "Extrusion kalibrieren",
    9: "Bett scannen",
    10: "Erste Schicht prüfen",
    11: "Druckplatte erkennen",
    12: "Micro-Lidar kalibrieren",
    13: "Referenzfahrt",
    14: "Düse reinigen",
    15: "Extrudertemperatur prüfen",
    16: "Pause durch Benutzer",
    17: "Pause: vordere Abdeckung offen",
    18: "Micro-Lidar kalibrieren",
    19: "Durchfluss kalibrieren",
    20: "Pause: Störung Düsentemperatur",
    21: "Pause: Störung Betttemperatur",
    22: "Filament entladen",
    23: "Pause: Schrittverlust",
    24: "Filament laden",
    25: "Motorgeräusch kalibrieren",
    26: "Pause: AMS verloren",
    27: "Pause: Lüfter Heizblock zu langsam",
    28: "Pause: Fehler Kammertemperatur",
    29: "Kammer kühlen",
    30: "Pause durch G-Code",
    31: "Motorgeräusch vorführen",
    32: "Pause: Düse mit Filament umwickelt",
    33: "Pause: Fehler Schneidwerk",
    34: "Pause: Fehler erste Schicht",
    35: "Pause: Düse verstopft",
    36: "Genauigkeit vor Kalibrierung prüfen",
    37: "Absolute Genauigkeit kalibrieren",
    38: "Genauigkeit nach Kalibrierung prüfen",
    39: "Düsen-Versatz kalibrieren",
    40: "Bett nivellieren (heiß)",
    41: "Schnellverschluss prüfen",
    42: "Tür und Abdeckung prüfen",
    43: "Laser kalibrieren",
    44: "Plattform prüfen",
    45: "Position Übersichtskamera prüfen",
    46: "Übersichtskamera kalibrieren",
    47: "Bett nivellieren 1",
    48: "Bett nivellieren 2",
    49: "Kammer heizen",
    50: "Heizbett abkühlen",
    51: "Kalibrierlinien drucken",
    52: "Material prüfen",
    53: "Live-Kamera kalibrieren",
    54: "Warten auf Betttemperatur",
    55: "Materialposition prüfen",
    56: "Versatz Schneidmodul kalibrieren",
    57: "Oberfläche vermessen",
    58: "Thermisch vorkonditionieren",
    59: "Referenzfahrt Messerhalter",
    60: "Kameraversatz kalibrieren",
    61: "Position Messerhalter kalibrieren",
    62: "Hotend-Wechsel testen",
    63: "Warten auf gleichmäßige Kammertemperatur",
    64: "Hotend vorbereiten",
    65: "Verklumpungserkennung Düse kalibrieren",
    66: "Kammerluft reinigen",
    67: "Drehachse vermessen",
    68: "Druckkopf zum Abfallschacht fahren",
    69: "Düse kühlen",
    70: "Druckkopf zur Bettmitte fahren",
    71: "Bogenanpassung (Arc Fitting)",
    72: "Hotend-Typ erkennen",
    73: "Ausrichtung Druckplatte erkennen",
    74: "Fremdkörper auf dem Heizbett suchen",
    75: "Fremdkörper unter dem Heizbett suchen",
    76: "Vor-Extrusion vor dem Druck",
    77: "AMS vorbereiten",
    82: "Heizbett stabilisieren",
}


def stage_text(value) -> str | None:
    """Deutscher Text zu `stg_cur`; Leerlauf (-1/255), fehlend oder unbekannt → None."""
    if isinstance(value, bool):
        return None
    try:
        sid = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if sid in IDLE_IDS:
        return None
    return STAGES_DE.get(sid)
