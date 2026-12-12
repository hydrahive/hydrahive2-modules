"""HA-Erststart ohne Klicks: Admin-Konto, Grundeinstellungen, Langzeit-Token.

Nutzt die Onboarding-API von Home Assistant (nur solange sie noch offen ist) und
danach die Websocket-API fuer den Langzeit-Token. Verifiziert gegen HAOS 18.4 /
HA 2026.12 (P0, 12.12.2026). Das Passwort wird generiert, nie vom Nutzer erfragt.
"""
from __future__ import annotations

import json
import secrets
import string

import httpx

_STEPS_AFTER_USER = ("core_config", "analytics", "integration")


class OnboardingError(RuntimeError):
    def __init__(self, code: str, **params):
        super().__init__(f"{code}: {params}")
        self.code = code
        self.params = params


def generate_password() -> str:
    while True:
        pw = secrets.token_urlsafe(18)
        if any(c.isdigit() for c in pw) and any(c in string.ascii_letters for c in pw):
            return pw


async def run_onboarding(http: httpx.AsyncClient, base: str, *, username: str, password: str) -> str:
    """Fuehrt alle Onboarding-Schritte aus und liefert das kurzlebige Access-Token."""
    client_id = base.rstrip("/") + "/"
    r = await http.get(f"{base}/api/onboarding")
    if r.status_code != 200:
        raise OnboardingError("ha_onboarding_unavailable", status=r.status_code)
    steps = {s["step"]: bool(s["done"]) for s in r.json()}
    if all(steps.values()):
        raise OnboardingError("ha_onboarding_done")
    if steps.get("user"):
        # Konto existiert, wir kennen aber keinen Zugang -> nicht raten, sauber melden.
        raise OnboardingError("ha_onboarding_partial")

    r = await http.post(f"{base}/api/onboarding/users", json={
        "client_id": client_id, "name": "HydraHive", "username": username,
        "password": password, "language": "de"})
    if r.status_code != 200:
        raise OnboardingError("ha_onboarding_failed", step="user", status=r.status_code)
    code = r.json()["auth_code"]
    r = await http.post(f"{base}/auth/token", data={
        "grant_type": "authorization_code", "code": code, "client_id": client_id})
    if r.status_code != 200:
        raise OnboardingError("ha_onboarding_failed", step="token", status=r.status_code)
    access = r.json()["access_token"]
    headers = {"Authorization": f"Bearer {access}"}
    for step in _STEPS_AFTER_USER:
        body = {"client_id": client_id, "redirect_uri": client_id + "?auth_callback=1"} \
            if step == "integration" else {}
        r = await http.post(f"{base}/api/onboarding/{step}", json=body, headers=headers)
        if r.status_code != 200:
            raise OnboardingError("ha_onboarding_failed", step=step, status=r.status_code)
    return access


async def create_long_lived_token(ws, access_token: str, *, client_name: str,
                                  lifespan_days: int = 3650) -> tuple[str, str]:
    """Websocket-Handshake + Langzeit-Token. Liefert (token, ha_version)."""
    await ws.recv()  # auth_required
    await ws.send(json.dumps({"type": "auth", "access_token": access_token}))
    hello = json.loads(await ws.recv())
    if hello.get("type") != "auth_ok":
        raise OnboardingError("ha_token_failed", reason="auth")
    await ws.send(json.dumps({
        "id": 1, "type": "auth/long_lived_access_token", "client_name": client_name,
        "client_icon": "",  # muss ein String sein: null lehnt HA mit invalid_format ab
        "lifespan": lifespan_days}))
    while True:
        msg = json.loads(await ws.recv())
        if msg.get("id") == 1:
            break
    if not msg.get("success") or not msg.get("result"):
        raise OnboardingError("ha_token_failed", reason=(msg.get("error") or {}).get("code", "unknown"))
    return msg["result"], hello.get("ha_version", "")


async def connect_ws(base: str):
    import websockets
    return await websockets.connect(base.replace("http", "ws", 1) + "/api/websocket", open_timeout=15)
