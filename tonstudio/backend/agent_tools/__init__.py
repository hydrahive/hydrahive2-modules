"""Werkzeuge für Agenten im Chat eines Projekts (Paket R): nur das Projekt des Laufs, Fremdtext gekennzeichnet. Lesen (R1) und
Vorschläge ablegen (R2). Übernehmen, verwerfen oder löschen kann nur der Mensch."""
from __future__ import annotations

from .propose import PROPOSE_NOTES
from .propose_arrangement import PROPOSE_ARRANGEMENT
from .propose_lyrics import PROPOSE_LYRICS
from .propose_mix import PROPOSE_MIX
from .read import TOOLS as READ_TOOLS

TOOLS = [*READ_TOOLS, PROPOSE_NOTES, PROPOSE_ARRANGEMENT, PROPOSE_LYRICS, PROPOSE_MIX]

__all__ = ["TOOLS"]
