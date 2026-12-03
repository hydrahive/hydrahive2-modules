"""Engine der Druck-Aufträge (S1 Teil 2): `tick()` nimmt höchstens EINEN `queued` Auftrag global (Blender teilt sich
die Maschine mit ComfyUI/anderen Modulen – ein Lauf kann Minuten dauern, zwei gleichzeitig wären zu viel).

Ablauf je Auftrag: queued → running → done | failed | cancelled

**Neustart-Entscheidung:** Ein Auftrag, der beim Serverstart noch `running` ist, wird sofort mit `failed`
(`bild3d_print_failed`, „durch einen Neustart unterbrochen“) beendet statt erneut auf `queued` gesetzt. Begründung:
`run_script` läuft synchron innerhalb des Tick-Aufrufs (`await printprep.prepare(...)`); ein `running`-Eintrag ohne
einen tatsächlich laufenden Prozess kann es nur geben, wenn der Server-Prozess selbst während des Laufs beendet
wurde – der Blender-Unterprozess ist dann mit Sicherheit tot (keine Daemon-Semantik, `run_script` räumt beim Exit
nichts asynchron weiter auf). Ein stillschweigendes Neu-Queuen würde denselben (ggf. teuren, minutenlangen) Lauf
unbemerkt wiederholen, ohne dass der Nutzer davon weiß; ein klarer Fehler mit Grund ist ehrlicher und entspricht dem
Vorbild in `engine.py` (`bild3d_interrupted` beim Haupt-Job).

Kein Netzaufruf: `printprep.prepare` ruft nur `run_script` (lokal, Sandbox, kein Netz).
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

from . import clock, printprep, printprep_store as pstore
from .errors import Bild3dError

logger = logging.getLogger(__name__)

RESTART_INTERRUPTED_TEXT = "Der Auftrag wurde durch einen Neustart unterbrochen und nicht automatisch neu gestartet."


def _fail(job_id: str, from_states: tuple[str, ...], code: str, detail: str = "") -> bool:
    err = Bild3dError(code, detail)
    return pstore.cas(job_id, from_states, state="failed", error_code=code, error_text=err.text(),
                      finished_at=clock.now())


def _recover_interrupted() -> None:
    """`running`-Aufträge als unterbrochen beenden.

    Es gibt keinen eigenen Startup-Hook für Module (`register()` läuft synchron beim Laden, vor dem ersten Tick).
    Das ist hier aber nicht nötig: `_run_one` awaited `printprep.prepare` direkt und kehrt erst danach zurück –
    `tick()` läuft nie parallel zu sich selbst (ein Job-Task pro Modul, `jobs.py`). Jeder `running`-Eintrag, der
    beim Eintritt in `tick()` schon existiert, kann deshalb nur von einem vorigen (inzwischen beendeten) Prozess
    stammen; der zugehörige Blender-Unterprozess ist dann mit Sicherheit tot. Siehe Moduldoku oben.
    """
    for job in pstore.running():
        _fail(job["id"], ("running",), "bild3d_print_failed", RESTART_INTERRUPTED_TEXT)


async def _run_one(job: dict) -> None:
    """Einen Auftrag von `queued` bis `done`/`failed` bringen. Läuft synchron im Tick (ein Blender-Lauf blockiert
    andere Druck-Aufträge, nicht aber den Rest des Servers – `await` gibt den Event-Loop zwischendurch frei)."""
    jid = job["id"]
    if not pstore.cas(jid, ("queued",), state="running", started_at=clock.now()):
        return                                                  # in der Zwischenzeit abgebrochen oder übernommen
    try:
        params = json.loads(job["params_json"] or "{}")
    except ValueError:
        params = {}
    try:
        report = await printprep.prepare(
            Path(job["workspace"]), job["model"], height_mm=params.get("height_mm"),
            voxel_mm=params.get("voxel_mm", printprep.DEFAULT_VOXEL_MM), base_mm=params.get("base_mm", 0.0),
            hollow_mm=params.get("hollow_mm", 0.0))
    except Bild3dError as err:
        _fail(jid, ("running",), err.code, err.detail)
        return
    except Exception as exc:                                     # noqa: BLE001 – ein Auftrag darf den Tick nie umwerfen
        logger.exception("bild3d-printprep: Auftrag %s unerwartet fehlgeschlagen", jid)
        _fail(jid, ("running",), "bild3d_print_failed", type(exc).__name__)
        return
    pstore.cas(jid, ("running",), state="done", report_json=json.dumps(report), finished_at=clock.now())


async def tick() -> None:
    """Ein Durchgang: höchstens ein `queued` Auftrag wird gestartet und zu Ende gebracht (global, nicht parallel).

    `_run_one` wird innerhalb dieses Aufrufs voll ausgewertet (`await`), bevor `tick()` zurückkehrt – der
    periodische Job (`jobs.py`) ruft `tick()` nie überlappend auf. Jeder `running`-Eintrag, der hier trotzdem
    gefunden wird, stammt deshalb von einem Server-Neustart während eines Laufs (siehe `_recover_interrupted`).
    """
    _recover_interrupted()
    if pstore.running():
        return                                                  # schon ein Lauf aktiv: warten, bis er fertig ist
    pending = pstore.queued()
    if not pending:
        return
    try:
        await _run_one(pending[0])
    except Exception:                                            # noqa: BLE001 – der Tick selbst darf nie werfen
        logger.exception("bild3d-printprep: tick fehlgeschlagen")
