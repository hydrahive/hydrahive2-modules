"""Werkzeuge für Agenten im Chat eines Projekts (Paket R): nur das Projekt des Laufs, Fremdtext gekennzeichnet. Lesen (R1),
Vorschläge ablegen (R2) und Hörproben (R4). Übernehmen, verwerfen oder löschen kann nur der Mensch."""
from __future__ import annotations

from .preview import PREVIEW
from .propose import PROPOSE_NOTES
from .propose_arrangement import PROPOSE_ARRANGEMENT
from .propose_lyrics import PROPOSE_LYRICS
from .propose_mix import PROPOSE_MIX
from .read import TOOLS as READ_TOOLS

TOOLS = [*READ_TOOLS, PROPOSE_NOTES, PROPOSE_ARRANGEMENT, PROPOSE_LYRICS, PROPOSE_MIX, PREVIEW]

__all__ = ["TOOLS"]
