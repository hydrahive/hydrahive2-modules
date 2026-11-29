from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bcrypt
import pytest
from _hh_isolation import (  # noqa: F401 - pytest-Hooks, über conftest registriert
    TEST_ROOT,
    isolated_root,
    only_own_files,
    only_own_rows,
    pytest_collection_finish,
    pytest_configure,
    pytest_runtest_call,
    pytest_runtest_setup,
    pytest_unconfigure,
    remove_test_tree,
)
from fastapi import FastAPI
from fastapi.testclient import TestClient

MODULE_DIR = Path(__file__).resolve().parents[1]
CORE_SRC = MODULE_DIR.parents[1] / "hydrahive2" / "core" / "src"
for path in (MODULE_DIR, CORE_SRC):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

_ROOT = TEST_ROOT
os.environ.update(
    {
        "HH_SECRET_KEY": "familie-test-secret-key",
        "HH_DISCORD_ENABLED": "0",
        "HH_WA_ENABLED": "0",
        "HH_AGENTLINK_URL": "",
        "HH_PG_MIRROR_DSN": "",
    }
)
(_ROOT / "data" / "agents").mkdir(parents=True, exist_ok=True)
(_ROOT / "config").mkdir(parents=True, exist_ok=True)
_password = bcrypt.hashpw(b"testpass123", bcrypt.gensalt()).decode("ascii")
USERS = {
    "admin": ("user-admin", "admin"),
    "mama": ("user-mama", "user"),
    "fremd": ("user-fremd", "user"),
    "opa": ("user-opa", "user"),
    "boss": ("user-boss", "admin"),
}
# Wie bei den anderen Modulen: Test-Nutzer im von _hh_isolation angelegten Wegwerf-Verzeichnis, nie im echten System.
(_ROOT / "config" / "users.json").write_text(
    json.dumps({n: {"user_id": uid, "password_hash": _password, "role": role} for n, (uid, role) in USERS.items()})
)

PREFIX = "/api/modules/familie"


@pytest.fixture(scope="session")
def app() -> FastAPI:
    from backend import router

    instance = FastAPI()
    instance.include_router(router, prefix=PREFIX)
    return instance


@pytest.fixture
def client(app: FastAPI):
    """Nach jedem Test nur die Familie-Zeilen entfernen, die er angelegt hat."""
    from hydrahive.db import init_db
    from hydrahive.db.connection import db
    from hydrahive.modules.migrations import apply_module_migrations

    init_db()
    apply_module_migrations("familie", MODULE_DIR / "migrations")
    with db() as conn:
        tables = [
            row[0] for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' "
                "AND name LIKE 'module\\_familie\\_%' ESCAPE '\\' ORDER BY name"
            )
        ]
    with only_own_rows(*tables):
        yield TestClient(app)


def headers(username: str) -> dict[str, str]:
    from hydrahive.api.middleware.auth import create_token

    user_id, role = USERS[username]
    return {"Authorization": f"Bearer {create_token(username, role, user_id)}"}


@pytest.fixture
def admin_headers() -> dict[str, str]:
    return headers("admin")


@pytest.fixture
def mama_headers() -> dict[str, str]:
    return headers("mama")


@pytest.fixture
def fremd_headers() -> dict[str, str]:
    return headers("fremd")
