"""Orchestrator: HA-Server per Klick bereitstellen, steuern, entfernen, ueberwachen.

Ablauf (jeder Schritt schreibt Status + Fortschritt in den Store, die UI pollt):
  preflight -> downloading -> creating -> booting -> waiting_ip -> waiting_ha
  -> onboarding -> ready
Faellt ein Schritt aus, steht status=error mit Fehlercode; die VM bleibt zum
Nachsehen (VNC im VM-Bereich) bestehen, "Zuruecksetzen" raeumt alles auf.
"""
from __future__ import annotations

import asyncio
import json
import logging

import httpx

from . import server_image, server_net, server_onboarding, server_store, server_vm

log = logging.getLogger(__name__)

TRANSIENT = ("preflight", "downloading", "creating", "booting", "waiting_ip",
             "waiting_ha", "onboarding")
ADMIN_USER = "hydrahive"
HA_PORTS = (80, 8123)   # HAOS/HA 2026.12 bedient 80; aeltere Staende 8123 (E2E 12.12.2026)

# Wartezeiten (in Tests verkuerzt)
IP_TIMEOUT = 300.0
HA_TIMEOUT = 900.0
HA_POLL = 10.0

_task: asyncio.Task | None = None


class SetupError(RuntimeError):
    def __init__(self, code: str, **params):
        super().__init__(f"{code}: {params}")
        self.code = code
        self.params = params


def is_running() -> bool:
    return _task is not None and not _task.done()


def _set(status: str, progress: int = 0, **extra) -> None:
    server_store.update(status=status, progress=progress, **extra)


async def start_setup(owner: str, *, activate: bool) -> dict:
    """Startet den Lauf im Hintergrund. Gibt den Anfangszustand zurueck."""
    global _task
    if is_running():
        raise SetupError("ha_setup_busy")
    existing = server_store.get()
    if existing and existing["status"] not in ("error", "idle"):
        raise SetupError("ha_server_exists")
    if existing:  # fehlgeschlagener Vorlauf: sauber neu beginnen
        await remove()
    server_store.create(owner, status="preflight", progress=0,
                        admin_user=ADMIN_USER, detail={"activate": bool(activate)})
    _task = asyncio.create_task(_run(owner, activate))
    return server_store.get()  # type: ignore[return-value]


async def _run(owner: str, activate: bool) -> None:
    try:
        await _pipeline(owner, activate)
    except SetupError as exc:
        _fail(exc.code, exc.params)
    except (server_image.ImageError, server_vm.VMError, server_onboarding.OnboardingError) as exc:
        _fail(exc.code, exc.params)
    except asyncio.CancelledError:
        _fail("ha_setup_cancelled", {})
        raise
    except Exception as exc:
        log.exception("HA-Setup fehlgeschlagen")
        _fail("ha_setup_unexpected", {"reason": type(exc).__name__})


def _fail(code: str, params: dict) -> None:
    server_store.update(status="error", error_code=code, error_params=params or None)


async def _pipeline(owner: str, activate: bool) -> None:
    # 1. Voraussetzungen
    pre = server_vm.preflight()
    server_store.update(detail={"activate": activate, "preflight": pre["checks"]})
    if not pre["ok"]:
        failed = [c["id"] for c in pre["checks"] if c["required"] and not c["ok"]]
        raise SetupError("ha_preflight_failed", failed=failed)

    # 2. Image
    _set("downloading", 0)
    image = await server_image.fetch_image(
        server_vm.cache_dir(), on_progress=lambda p: server_store.update(progress=p))
    server_store.update(haos_version=server_image.PINNED.version)

    # 3. VM
    _set("creating", 0)
    vm_id = await server_vm.create(owner, image)
    mac = server_vm.mac_for(vm_id)
    server_store.update(vm_id=vm_id, mac=mac)
    await server_vm.start(vm_id)

    # 4. IP
    _set("waiting_ip", 0)
    ip = await server_net.find_ip(mac, server_vm.bridge(), timeout=IP_TIMEOUT)
    if not ip:
        raise SetupError("ha_ip_not_found")
    server_store.update(ip=ip)

    # 5. HA-Core laeuft (laedt beim ersten Start nach, einige Minuten)
    _set("waiting_ha", 0)
    port = await _wait_ha(ip)
    base = server_net.base_url(ip, port)
    server_store.update(port=port)

    # 6. Onboarding + Token
    _set("onboarding", 0)
    password = server_onboarding.generate_password()
    # Passwort VOR dem Onboarding sichern: bricht danach etwas ab, ist der Zugang nicht verloren.
    server_store.update(admin_pw_enc=server_store.encrypt(password))
    async with httpx.AsyncClient(timeout=30.0) as http:
        access = await server_onboarding.run_onboarding(http, base, username=ADMIN_USER, password=password)
    ws = await server_onboarding.connect_ws(base)
    try:
        token, ha_version = await server_onboarding.create_long_lived_token(
            ws, access, client_name="HydraHive")
    finally:
        await ws.close()
    server_store.update(token_enc=server_store.encrypt(token), ha_version=ha_version)

    # 7. Fertig (+ ggf. als aktive Verbindung eintragen)
    _set("ready", 100, error_code=None, error_params=None)
    if activate:
        activate_connection()
    server_image.free_cache(server_vm.cache_dir())


async def _wait_ha(ip: str, *, transport: httpx.AsyncBaseTransport | None = None) -> int:
    """Wartet, bis HA wirklich antwortet, und liefert den Port (80 oder 8123).

    Bereit heisst: GET /api/onboarding -> 200 mit JSON-Liste. Der Supervisor-Platzhalter
    davor antwortet mit 307-Weiterleitung und zaehlt NICHT."""
    loop = asyncio.get_running_loop()
    end = loop.time() + HA_TIMEOUT
    async with httpx.AsyncClient(timeout=10.0, follow_redirects=False, transport=transport) as http:
        while loop.time() < end:
            for port in HA_PORTS:
                try:
                    r = await http.get(f"{server_net.base_url(ip, port)}/api/onboarding")
                    if r.status_code == 200 and isinstance(r.json(), list):
                        return port
                except (httpx.HTTPError, json.JSONDecodeError):
                    pass
            await asyncio.sleep(HA_POLL)
    raise SetupError("ha_core_timeout")


# --- aktive Verbindung (URL + Token in den System-Settings) -----------------

def activate_connection() -> None:
    from hydrahive.settings.overrides import set_override
    rec = server_store.get()
    token = server_store.secret(rec, "token_enc")
    if not rec or not rec.get("ip") or not token:
        raise SetupError("ha_server_not_ready")
    set_override("homeassistant_url", server_net.base_url(rec["ip"], rec.get("port") or 80))
    set_override("homeassistant_token", token)
    detail = dict(rec.get("detail") or {})
    detail["activated"] = True
    server_store.update(detail=detail)


def _deactivate_if_ours(rec: dict) -> None:
    from hydrahive.settings.overrides import clear_override, resolve
    if rec.get("ip") and resolve("homeassistant_url") == server_net.base_url(rec["ip"], rec.get("port") or 80):
        clear_override("homeassistant_url")
        clear_override("homeassistant_token")


# --- Steuerung ---------------------------------------------------------------

async def power(action: str) -> dict:
    rec = server_store.get()
    if not rec or not rec.get("vm_id") or rec["status"] != "ready":
        raise SetupError("ha_server_not_ready")
    vm_id = rec["vm_id"]
    if action == "start":
        server_store.update(want_running=1)
        await server_vm.start(vm_id)
    elif action == "stop":
        server_store.update(want_running=0)
        await server_vm.stop(vm_id)
    elif action == "restart":
        server_store.update(want_running=1)
        await server_vm.stop(vm_id)
        await server_vm.start(vm_id)
    else:
        raise SetupError("ha_power_action_invalid", action=action)
    return server_store.public(server_store.get())  # type: ignore[return-value]


async def remove() -> None:
    """Server samt VM entfernen (die HA-Daten in der VM sind danach weg)."""
    if _task is not None and not _task.done():
        _task.cancel()
        try:
            await _task
        except asyncio.CancelledError:
            pass
    rec = server_store.get()
    if rec:
        if rec.get("vm_id"):
            await server_vm.delete(rec["vm_id"])
        _deactivate_if_ours(rec)
    server_store.delete()
    server_image.free_cache(server_vm.cache_dir())


# --- Ueberwachung (Hintergrundjob) -------------------------------------------

async def watch() -> None:
    """Alle ~60 s: unterbrochene Laeufe melden, VM nach Host-Neustart wieder starten,
    geaenderte IP (DHCP) nachziehen."""
    rec = server_store.get()
    if not rec:
        return
    if rec["status"] in TRANSIENT and not is_running():
        _fail("ha_setup_interrupted", {})
        return
    if rec["status"] != "ready" or not rec.get("vm_id"):
        return
    state = server_vm.state(rec["vm_id"])
    if state is None:
        _fail("ha_vm_missing", {})
        return
    if rec.get("want_running") and state not in ("running", "starting"):
        log.info("HA-VM nicht aktiv (%s) — starte neu", state)
        try:
            await server_vm.start(rec["vm_id"])
        except server_vm.VMError as exc:
            log.warning("HA-VM Neustart fehlgeschlagen: %s", exc.code)
        return
    if state == "running" and rec.get("mac"):
        ip = server_net.parse_neighbors(await server_net.neighbors(server_vm.bridge()), rec["mac"])
        if ip and ip != rec.get("ip"):
            log.info("HA-VM hat neue IP %s (vorher %s)", ip, rec.get("ip"))
            was_active = bool((rec.get("detail") or {}).get("activated"))
            server_store.update(ip=ip)
            if was_active:
                activate_connection()
