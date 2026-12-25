"""Was alle Werkzeuge zum Vorschlagen gemeinsam haben: Angaben prüfen, ablegen und sagen, dass sich am Song nichts geändert hat."""
from __future__ import annotations

from pydantic import ValidationError

from hydrahive.tools.base import ToolContext

from .. import proposals
from ..proposal_model import MAX_REASON, MAX_TITLE, one_line
from .scope import Refused

SONG_ID = {"type": "string", "description": "ID des Songs (aus tonstudio_songs)."}
TITLE = {"type": "string", "description": f"Kurzer Name, höchstens {MAX_TITLE} Zeichen."}
REASON = {"type": "string", "description": "Ein bis zwei Sätze für den Nutzer: was es ist und warum es passt."}


def checked_text(value: object, name: str, most: int) -> str:
    text = one_line(value) if isinstance(value, str) else ""
    if not 1 <= len(text) <= most:
        raise Refused(f"{name} muss ein Text mit 1 bis {most} Zeichen sein.")
    return text


def heading(args: dict) -> dict:
    return {"title": checked_text(args.get("title"), "title", MAX_TITLE), "reason": checked_text(args.get("reason"), "reason", MAX_REASON)}


def _agent_name(ctx: ToolContext) -> str:
    from hydrahive.agents import config as agent_config
    agent = agent_config.get(ctx.agent_id) if ctx.agent_id else None
    return one_line(str((agent or {}).get("name") or "Agent"))[:200]


def store(pid: str, song: dict, ctx: ToolContext, body: dict) -> tuple[str, int]:
    """Legt den Vorschlag ab. Ergibt seine ID und wie viele jetzt offen sind."""
    try:
        made = proposals.create(pid, song["id"], {
            **body, "song_version": song["version"],
            "origin": {"agent_id": ctx.agent_id or "", "agent": _agent_name(ctx), "session_id": ctx.session_id or "", "user": ctx.user_id}})
    except ValidationError as e:
        raise Refused("Der Vorschlag passt nicht in das Song-Format, es wurde nichts abgelegt.") from e
    except proposals.ProposalsFull as e:
        raise Refused(f"{e}. Bitte den Nutzer, im Tonstudio zuerst welche zu übernehmen oder zu verwerfen.") from e
    except (proposals.ProposalsUnreadable, OSError) as e:
        raise Refused("Die Ablage für Vorschläge dieses Songs ist beschädigt, es wurde nichts abgelegt.") from e
    if made is None:
        raise Refused("Diesen Song gibt es in diesem Projekt nicht mehr.")
    return made[0]["id"], made[1]


def named(lines: list[str], most: int) -> list[str]:
    """Die ersten Zeilen, der Rest nur als Zahl"""
    return [*lines[:most], *([f"und {len(lines) - most} weitere"] if len(lines) > most else [])]


def report(proposal_id: str, what: str, not_yet: str, remarks: list[str], count: int, where: str = "Am Song") -> str:
    """``not_yet``: was der Agent dem Nutzer nicht als schon geschehen melden darf"""
    return "\n".join([
        f"Vorschlag {proposal_id} abgelegt: {what}.",
        f"{where} wurde NICHTS geändert. Ob der Vorschlag übernommen oder verworfen wird, entscheidet der Mensch im Tonstudio. Sag nicht, {not_yet}.",
        *remarks, f"Offene Vorschläge zu diesem Song: {count} von höchstens {proposals.MAX_OPEN}."])
