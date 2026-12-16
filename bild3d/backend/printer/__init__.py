"""Bambu-Lab-Drucker lokal (MQTT/FTPS) -- Etappe S4a, nur Backend (siehe `ziele/bild3d-studio.md` §5 S4).

Eigene Datei-Gruppe, weil sie Netz und Geheimnisse hat und einzeln geprüft werden muss (Sicherheits-Review
Pflicht laut Zieldokument §6 T8). Nichts hier spricht je mit einem Host außerhalb eines privaten Netzes
(`net_guard`); der Zugangscode steht nie in der Datenbank, nur im Kern-Credential-Store (`credentials`).
"""
from __future__ import annotations

from .poller import POLL_INTERVAL_SECONDS, tick
from .routes import router
from .tools import PRINTER_TOOLS as _READ_TOOLS
from .tools_precheck import PRINTER_PRECHECK

PRINTER_TOOLS = [*_READ_TOOLS, PRINTER_PRECHECK]     # Weg a: KEIN Start-Werkzeug, nur lesen + hochladen + prüfen

__all__ = ["router", "tick", "POLL_INTERVAL_SECONDS", "PRINTER_TOOLS"]
