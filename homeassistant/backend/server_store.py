"""Persistenz des HA-Servers (eine Zeile) + verschluesselte Zugangsdaten.

Passwort/Token werden mit dem Master-Key des Kerns verschluesselt (AES-GCM).
`public()` liefert nie Geheimnisse — nur dieser Store kennt `*_enc`.
"""
from __future__ import annotations

import json

from hydrahive.db.connection import db
from hydrahive.settings import settings

_JSON = ("detail", "error_params")
_SECRET = ("admin_pw_enc", "token_enc")
_NOW = "strftime('%Y-%m-%dT%H:%M:%SZ','now')"
_ALLOWED = {
    "owner", "vm_id", "status", "progress", "detail", "error_code", "error_params",
    "haos_version", "ha_version", "mac", "ip", "port", "admin_user", "admin_pw_enc", "token_enc",
    "want_running",
}


def _crypto():
    from hydrahive.credentials import _crypto
    return _crypto


def encrypt(plain: str) -> str:
    return _crypto().encrypt(plain, settings.data_dir)


def decrypt(value: str) -> str:
    return _crypto().decrypt(value, settings.data_dir)


def _row(r) -> dict:
    d = dict(r)
    for k in _JSON:
        d[k] = json.loads(d[k]) if d.get(k) else None
    return d


def get() -> dict | None:
    with db() as c:
        r = c.execute("SELECT * FROM module_homeassistant_server WHERE id = 1").fetchone()
    return _row(r) if r else None


def create(owner: str, **fields) -> dict:
    """Ersetzt eine evtl. vorhandene Zeile komplett (frischer Setup-Lauf)."""
    delete()
    with db() as c:
        c.execute("INSERT INTO module_homeassistant_server (id, owner) VALUES (1, ?)", (owner,))
    if fields:
        update(**fields)
    return get()  # type: ignore[return-value]


def update(**fields) -> None:
    bad = set(fields) - _ALLOWED
    if bad:
        raise KeyError(f"unbekannte Felder: {sorted(bad)}")
    sets, vals = [f"updated_at = {_NOW}"], []
    for k, v in fields.items():
        if k in _JSON and v is not None:
            v = json.dumps(v, ensure_ascii=False)
        sets.append(f"{k} = ?")
        vals.append(v)
    with db() as c:
        c.execute(f"UPDATE module_homeassistant_server SET {', '.join(sets)} WHERE id = 1", vals)


def delete() -> None:
    with db() as c:
        c.execute("DELETE FROM module_homeassistant_server WHERE id = 1")


def secret(rec: dict | None, key: str) -> str | None:
    """Entschluesselt `admin_pw_enc` / `token_enc` (None wenn nicht gesetzt)."""
    if not rec or key not in _SECRET or not rec.get(key):
        return None
    return decrypt(rec[key])


def public(rec: dict | None) -> dict | None:
    """Fuer API/UI: ohne Geheimnisse."""
    if rec is None:
        return None
    out = {k: v for k, v in rec.items() if k not in _SECRET}
    if rec.get("ip"):
        port = rec.get("port") or 80
        out["url"] = f"http://{rec['ip']}" if port == 80 else f"http://{rec['ip']}:{port}"
    out["has_token"] = bool(rec.get("token_enc"))
    out["has_password"] = bool(rec.get("admin_pw_enc"))
    return out
