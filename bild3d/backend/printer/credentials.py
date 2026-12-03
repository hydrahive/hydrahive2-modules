"""Zugangscode eines Druckers im Kern-Credential-Store (Vorbild: cryptoboard/backend/alchemy_key.py).

Der Code steht NIE in der Tabelle `module_bild3d_printers` und NIE im Workspace. Name je Drucker
`bild3d_printer_<id>`, Typ `basic` (Nutzer `bblp` fest, Passwort = Zugangscode), url_pattern auf den
eingetragenen Host (konkreter Host -- kein `*`, siehe `has_concrete_host`). Der Wert wird nie nach außen
zurückgegeben; `get_access_code` ist nur für interne Aufrufer (MQTT-/FTPS-Client).
"""
from __future__ import annotations

from hydrahive.credentials.models import Credential
from hydrahive.credentials.store import delete_credential, get_credential, save_credential

MQTT_USER = "bblp"


def _name(printer_id: str) -> str:
    """Credential-Name: `bild3d_printer_<id ohne Bindestriche>`. `store.create()` erzeugt `printer_id` als
    `uuid.uuid4()` (36 Zeichen inkl. 4 Bindestrichen) -- mit dem Präfix wären das 51 Zeichen, `NAME_RE` im
    Kern-Credential-Store erlaubt aber nur 50 (`^[a-z0-9][a-z0-9_-]{0,49}$`). Ohne Bindestriche bleiben 47."""
    return f"bild3d_printer_{printer_id.replace('-', '')}"


def set_access_code(username: str, printer_id: str, host: str, access_code: str) -> tuple[bool, str]:
    """Speichert den Zugangscode. Rückgabe (ok, Fehlercode-oder-leer)."""
    code = access_code.strip()
    if not code:
        return False, "bild3d_printer_code_empty"
    cred = Credential(
        name=_name(printer_id), type="basic", value=code, url_pattern=f"bambu-mqtt://{host}/*",
        description="Bambu-Lab-Zugangscode (lokal, LAN-Access-Code vom Display) -- nie im Klartext ausgegeben",
    )
    ok, err = save_credential(username, cred)
    if not ok:
        return False, err or "bild3d_printer_code_save_failed"
    return True, ""


def get_access_code(username: str, printer_id: str) -> str | None:
    """Nur für interne Aufrufer (MQTT-/FTPS-Client) -- nie an eine API-Antwort oder ein Log geben."""
    cred = get_credential(username, _name(printer_id))
    return cred.value if cred and cred.value else None


def has_access_code(username: str, printer_id: str) -> bool:
    return get_credential(username, _name(printer_id)) is not None


def delete_access_code(username: str, printer_id: str) -> bool:
    return delete_credential(username, _name(printer_id))
