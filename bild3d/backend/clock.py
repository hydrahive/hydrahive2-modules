"""Eine Uhr für das ganze Modul (Unix-Sekunden). Tests tauschen sie aus, um Zeitlimits ohne Warten zu prüfen."""
from __future__ import annotations

import time


def now() -> float:
    return time.time()
