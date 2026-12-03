"""Bambu-Lab-Drucker lokal (MQTT/FTPS) -- Etappe S4a, nur Backend (siehe `ziele/bild3d-studio.md` §5 S4).

Eigene Datei-Gruppe, weil sie Netz und Geheimnisse hat und einzeln geprüft werden muss (Sicherheits-Review
Pflicht laut Zieldokument §6 T8). Nichts hier spricht je mit einem Host außerhalb eines privaten Netzes
(`net_guard`); der Zugangscode steht nie in der Datenbank, nur im Kern-Credential-Store (`credentials`).
"""
from __future__ import annotations

from .poller import POLL_INTERVAL_SECONDS, tick
from .routes import router
from .tools import PRINTER_TOOLS

__all__ = ["router", "tick", "POLL_INTERVAL_SECONDS", "PRINTER_TOOLS"]
