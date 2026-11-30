"""Auftrags-Engine der 3D-Werkstatt: `tick()` treibt die Aufträge über die Backend-Schnittstelle voran.

Der Rahmen ruft `tick()` periodisch auf (`ctx.register_job`, siehe `__init__.py`). Der Zustand liegt nur in der Datenbank
(`store`), nie im Speicher: Nach einem Neustart macht der nächste `tick()` genau dort weiter, wo der letzte aufgehört hat.

Ablauf je Auftrag:  queued → running → post → done | failed | cancelled

- **Start:** höchstens EIN Auftrag je Backend ist `running` oder `post`; weitere bleiben `queued`. Der Auftrag wird zuerst per
  Vergleichen-und-Setzen (`store.cas`) als `running` übernommen und erst danach beim Backend abgegeben. So startet ihn kein
  zweiter Lauf doppelt. Bricht der Server zwischen Übernahme und Abgabe ab, hat der Auftrag keine Referenz und wird beim
  nächsten Tick mit `bild3d_interrupted` beendet (lieber neu starten als zweimal rechnen).
- **Fortschritt:** `poll` je Tick. Ein Fehler oder Zeitüberschreitung beim Abfragen zählt (`poll_failures`); erst nach
  `MAX_POLL_FAILURES` hintereinander gilt das Backend als verloren. Das Backend kennt die Referenz nicht mehr → sofort verloren.
- **Fertig:** rohes GLB holen → `post` → `mesh.process` (Farbe aus dem Eingabebild, vereinfachen, ausrichten) → `post.finalize` (legt `<workspace>/models/<name>.glb`
  und `.json` ab) → `done`.
  Ein Neustart in `post` holt das Ergebnis einfach noch einmal.
- **Zeitlimit:** `timeout_s` (Standard 30 min) ab dem Start. Danach `failed` mit `bild3d_timeout` und `backend.cancel`.
- **Abbruch:** setzt ein Werkzeug den Zustand auf `cancelled`, ruft der nächste Tick `backend.cancel` und löscht die Referenz.
- **Hängendes Backend (P8):** jeder Backend-Aufruf läuft unter `asyncio.wait_for(BACKEND_CALL_TIMEOUT)`; die Aufträge eines
  Ticks laufen nebeneinander (`gather`). Ein Aufruf, der nie antwortet, hält also weder den Tick noch andere Aufträge auf und
  blockiert nie die Shell: Die Werkzeuge kehren sofort zurück, die Arbeit macht dieser Hintergrundjob.
- Kein Netzaufruf nach außen: Die Engine spricht nur mit dem eingerichteten Backend (`backends.current()`). Ohne Backend
  scheitern wartende Aufträge mit `bild3d_no_backend`.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from pathlib import Path

from . import backends, clock, images, mesh, post, store
from .backends import Backend, JobSpec
from .errors import Bild3dError

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_S = 1800            # Zeitlimit je Auftrag (30 min), ab dem Start
BACKEND_CALL_TIMEOUT = 30.0         # Sekunden je Aufruf an das Backend
POST_TIMEOUT = 120.0                # Sekunden für Ablegen des Ergebnisses
MESH_TIMEOUT = 120.0                # Sekunden für die Nachbearbeitung (`mesh.process`, gltfpack)
MAX_POLL_FAILURES = 5               # Abfragen in Folge, die scheitern, bevor das Backend als verloren gilt
_SAFE_DETAIL = re.compile(r"[^A-Za-z0-9_.:-]+")


class _Timeout(Exception):
    """Ein Backend-Aufruf hat nicht rechtzeitig geantwortet."""


async def _call(awaitable):
    """Backend-Aufruf mit festem Zeitlimit; Zeitüberschreitung wird zu `_Timeout`."""
    try:
        return await asyncio.wait_for(awaitable, timeout=BACKEND_CALL_TIMEOUT)
    except asyncio.TimeoutError:
        raise _Timeout() from None


def _detail(value: str) -> str:
    """Text eines Backends nie roh übernehmen: nur kurze, harmlose Zeichen."""
    return _SAFE_DETAIL.sub("", value or "")[:60]


def _fail(job_id: str, from_states: tuple[str, ...], code: str, detail: str = "") -> bool:
    err = Bild3dError(code, detail)
    return store.cas(job_id, from_states, state="failed", error_code=code, error_text=err.text(), finished_at=clock.now())


async def _cancel_quietly(backend: Backend | None, ref: str | None) -> None:
    """Backend benachrichtigen, best effort: ein Fehler hier darf nie etwas anderes aufhalten."""
    if backend is None or not ref:
        return
    try:
        await _call(backend.cancel(ref))
    except Exception as exc:                                  # noqa: BLE001 – Abbruch ist nur eine Bitte
        logger.warning("bild3d: Abbruch beim Backend fehlgeschlagen (%s)", type(exc).__name__)


def _build_spec(job: dict) -> JobSpec:
    workspace = Path(job["workspace"])
    image = images.load_image(workspace, job["image"])
    try:
        view_paths = [p for p in json.loads(job["views"] or "[]") if isinstance(p, str)]
    except ValueError:
        view_paths = []
    views = tuple(images.load_image(workspace, p) for p in view_paths)
    return JobSpec(job_id=job["id"], image=image, views=views, prompt=job["prompt"], max_triangles=job["max_triangles"],
                   height_m=job["height_m"], quality=job["quality"])


async def _start(job: dict, backend: Backend | None) -> None:
    """queued → running: übernehmen, Bilder erneut prüfen und lesen, beim Backend abgeben."""
    jid = job["id"]
    if backend is None:
        _fail(jid, ("queued",), "bild3d_no_backend")
        return
    if not store.cas(jid, ("queued",), state="running", backend=backend.name, started_at=clock.now()):
        return                                                  # abgebrochen oder von einem anderen Lauf übernommen
    try:
        spec = await asyncio.to_thread(_build_spec, job)
    except Bild3dError as err:
        _fail(jid, ("running",), err.code, err.detail)
        return
    try:
        ref = await _call(backend.submit(spec))
    except _Timeout:
        _fail(jid, ("running",), "bild3d_backend_lost", "Backend antwortet nicht")
        return
    except Bild3dError as err:                                  # Backend nennt den Grund selbst (Modell fehlt, nicht erreichbar …)
        _fail(jid, ("running",), err.code, err.detail)
        return
    except Exception as exc:                                    # noqa: BLE001
        logger.warning("bild3d: Abgabe fehlgeschlagen (%s)", type(exc).__name__)
        _fail(jid, ("running",), "bild3d_backend_error", "Abgabe fehlgeschlagen")
        return
    if not store.cas(jid, ("running",), backend_ref=str(ref)):
        await _cancel_quietly(backend, str(ref))                # in der Zwischenzeit abgebrochen: Backend wieder freigeben


async def _finish(job: dict, backend: Backend) -> None:
    """Ergebnis holen und ablegen (Zustand `post`)."""
    jid, ref = job["id"], job["backend_ref"]
    try:
        glb = await _call(backend.fetch_result(ref))
    except Bild3dError as err:
        _fail(jid, ("post",), err.code, err.detail)
        return
    except Exception as exc:                                    # noqa: BLE001
        logger.warning("bild3d: Ergebnis holen fehlgeschlagen (%s)", type(exc).__name__)
        _fail(jid, ("post",), "bild3d_backend_lost", "Ergebnis nicht abholbar")
        return
    try:
        # Nachbearbeitung vor dem Ablegen: vereinfachen, ausrichten, verkleinern. Jeder Fehler (`bild3d_node_missing`,
        # `bild3d_timeout`, kaputtes GLB …) beendet den Auftrag als `failed` mit Code; ein rohes GLB wird nie abgelegt.
        # Das Eingabebild noch einmal sicher lesen (eigene Pfadprüfung, keine Links): daraus kommt die Farbe. Ist es nicht
        # mehr lesbar (gelöscht, ersetzt), bleibt das Modell grau – das ist kein Grund, den Auftrag scheitern zu lassen.
        try:
            image = (await asyncio.to_thread(images.load_image, Path(job["workspace"]), job["image"])).data
        except Bild3dError:
            image = None
        glb, stats = await mesh.process(glb, max_triangles=job["max_triangles"], height_m=job["height_m"],
                                        timeout_s=MESH_TIMEOUT, image=image)
        glb_rel, json_rel = await asyncio.wait_for(asyncio.to_thread(post.finalize, job, glb, stats), timeout=POST_TIMEOUT)
    except Bild3dError as err:
        _fail(jid, ("post",), err.code, err.detail)
        return
    except Exception as exc:                                    # noqa: BLE001 – Dateifehler, Zeitlimit
        logger.warning("bild3d: Ablegen fehlgeschlagen (%s)", type(exc).__name__)
        _fail(jid, ("post",), "bild3d_post_failed")
        return
    if not store.cas(jid, ("post",), state="done", progress=1.0, result_glb=glb_rel, result_json=json_rel,
                     finished_at=clock.now()):
        post.remove_results(Path(job["workspace"]), glb_rel, json_rel)    # in der Zwischenzeit abgebrochen: nichts liegen lassen


async def _advance(job: dict, backend: Backend | None) -> None:
    """Ein laufender Auftrag (`running` oder `post`) um einen Schritt weiter."""
    jid, state, ref = job["id"], job["state"], job["backend_ref"]
    if backend is None or not ref:
        code = "bild3d_backend_lost" if backend is None else "bild3d_interrupted"
        _fail(jid, (state,), code)
        return
    started = job["started_at"] or job["created_at"]
    if clock.now() - started > job["timeout_s"]:
        if _fail(jid, (state,), "bild3d_timeout"):
            await _cancel_quietly(backend, ref)
        return
    if state == "post":
        await _finish(job, backend)
        return
    try:
        status = await _call(backend.poll(ref))
    except Exception as exc:                                    # noqa: BLE001 – Zeitüberschreitung und Fehler zählen gleich
        failures = job["poll_failures"] + 1
        logger.warning("bild3d: Abfrage fehlgeschlagen (%s), %d. in Folge", type(exc).__name__, failures)
        if failures >= MAX_POLL_FAILURES:
            if _fail(jid, ("running",), "bild3d_backend_lost", "Backend antwortet nicht"):
                await _cancel_quietly(backend, ref)
        else:
            store.cas(jid, ("running",), poll_failures=failures)
        return
    if job["poll_failures"]:
        store.cas(jid, ("running",), poll_failures=0)
    if status.state == "unknown":
        _fail(jid, ("running",), "bild3d_backend_lost")
    elif status.state == "failed":
        _fail(jid, ("running",), "bild3d_backend_error", _detail(status.error_code))
    elif status.state == "done":
        if store.cas(jid, ("running",), state="post", progress=1.0):
            await _finish({**job, "state": "post"}, backend)
    else:
        store.cas(jid, ("running",), progress=max(0.0, min(0.99, float(status.progress))))


async def _deliver_cancel(job: dict, backend: Backend | None) -> None:
    """Abgebrochenen Auftrag beim Backend abmelden und die Referenz löschen (nur einmal versuchen)."""
    await _cancel_quietly(backend, job["backend_ref"])
    store.cas(job["id"], ("cancelled",), backend_ref=None)


async def _guard(coro, label: str) -> None:
    try:
        await coro
    except Exception:                                           # noqa: BLE001 – ein Auftrag darf nie den Tick umwerfen
        logger.exception("bild3d: %s", label)


async def tick() -> None:
    """Ein Durchgang des periodischen Jobs. Darf jederzeit abbrechen oder neu gestartet werden."""
    backend = backends.current()
    active = store.active()
    pending_cancel = store.cancelled_pending()
    running = [j for j in active if j["state"] in ("running", "post")]
    busy = {j["backend"] for j in running}
    starts: list[dict] = []
    taken: set[str] = set()
    for job in active:
        if job["state"] != "queued":
            continue
        target = backend.name if backend is not None else ""
        if backend is not None and (target in busy or target in taken):
            continue                                            # ein Auftrag je Backend: dieser wartet
        starts.append(job)
        taken.add(target)
    work = [_guard(_advance(j, backend), f"Auftrag {j['id']} voranbringen") for j in running]
    work += [_guard(_start(j, backend), f"Auftrag {j['id']} starten") for j in starts]
    work += [_guard(_deliver_cancel(j, backend), f"Abbruch {j['id']} melden") for j in pending_cancel]
    if work:
        await asyncio.gather(*work)
