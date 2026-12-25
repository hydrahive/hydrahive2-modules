"""Vorschläge von Agenten zu einem Song: lesen und den Zustand melden (Paket R2). Abgelegt werden sie nur von Agenten
(agent_tools/propose.py, propose_arrangement.py), übernommen wird im Browser."""
from __future__ import annotations

from collections.abc import Callable

from fastapi import APIRouter, status

from hydrahive.api.middleware.errors import coded

from . import proposals
from ._http import Auth, guard, song_not_found

router = APIRouter()
BASE = "/projects/{project_id}/songs/{song_id}/proposals"


def _answer(run: Callable[[], dict | None]) -> dict:
    try:
        found = run()
    except proposals.ProposalMissing as e:
        raise coded(status.HTTP_404_NOT_FOUND, "proposal_not_found") from e
    except proposals.ProposalState as e:
        raise coded(status.HTTP_409_CONFLICT, "proposal_state", current=e.current) from e
    except proposals.ProposalsFull as e:
        raise coded(status.HTTP_409_CONFLICT, "proposals_full", limit=proposals.MAX_OPEN) from e
    except proposals.ProposalsUnreadable as e:
        raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "proposal_unreadable") from e
    if found is None:
        raise song_not_found()
    return found


@router.get(BASE)
def list_proposals(project_id: str, song_id: str, auth: Auth) -> dict:
    """``{proposals, unreadable}``, neueste zuerst, ohne die Noten selbst"""
    guard(auth[0], project_id)
    return _answer(lambda: proposals.listing(project_id, song_id))


@router.get(BASE + "/{proposal_id}")
def get_proposal(project_id: str, song_id: str, proposal_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    return _answer(lambda: proposals.get(project_id, song_id, proposal_id))


@router.post(BASE + "/{proposal_id}/accept")
def accept_proposal(project_id: str, song_id: str, proposal_id: str, auth: Auth) -> dict:
    """Nur melden: Die Noten hat der Browser schon in den Song gesetzt. ``changed`` ist falsch, wenn es schon so war."""
    guard(auth[0], project_id)
    return _answer(lambda: proposals.change(project_id, song_id, proposal_id, "accepted"))


@router.post(BASE + "/{proposal_id}/discard")
def discard_proposal(project_id: str, song_id: str, proposal_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    return _answer(lambda: proposals.change(project_id, song_id, proposal_id, "discarded"))


@router.post(BASE + "/{proposal_id}/restore")
def restore_proposal(project_id: str, song_id: str, proposal_id: str, auth: Auth) -> dict:
    """Wieder offen, auch nach dem Übernehmen: Das lässt sich im Browser rückgängig machen."""
    guard(auth[0], project_id)
    return _answer(lambda: proposals.change(project_id, song_id, proposal_id, "open"))
