"""Eigene Regeln des Logical-Editors: alle lesen, alle ersetzen."""
from __future__ import annotations

import json

from fastapi import APIRouter, Request, status
from fastapi.concurrency import run_in_threadpool
from pydantic import ValidationError

from hydrahive.api.middleware.errors import coded

from . import rules
from ._http import Auth, guard
from .rule_model import MAX_RULES_BYTES

router = APIRouter()
BASE = "/projects/{project_id}/rules"


def _unreadable():
    return coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "rules_unreadable")


def _invalid(message: str, code: int = 422):
    return coded(code, "invalid_rules", message=message)


@router.get(BASE)
def get_rules(project_id: str, auth: Auth) -> dict:
    """``{version, rules}``. Ohne gespeicherte Regeln ist ``version`` 0."""
    guard(auth[0], project_id)
    try:
        return rules.get(project_id)
    except rules.RulesUnreadable as e:
        raise _unreadable() from e


@router.put(BASE)
async def put_rules(project_id: str, request: Request, auth: Auth) -> dict:
    """``{expected_version, rules}``, Antwort wie beim Lesen. Zugang und Größe zählen, bevor etwas ausgewertet wird."""
    guard(auth[0], project_id)
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_RULES_BYTES:
            raise _invalid(f"Sie sind zusammen zu groß (höchstens {MAX_RULES_BYTES // 1024} KB)", 413)
    try:
        return await run_in_threadpool(lambda: rules.save(project_id, json.loads(raw)))
    except ValidationError as e:
        first = e.errors(include_url=False, include_input=False)[0]
        own = (first.get("ctx") or {}).get("error")
        where = ".".join(str(p) for p in first["loc"])
        raise _invalid(str(own or f"{where}: {first['msg']}")[:400]) from e
    except (ValueError, RecursionError) as e:
        raise _invalid("Die Anfrage ist kein gültiges JSON") from e
    except rules.RulesConflict as e:
        raise coded(status.HTTP_409_CONFLICT, "rules_conflict", current=e.current) from e
    except rules.RulesUnreadable as e:
        raise _unreadable() from e
