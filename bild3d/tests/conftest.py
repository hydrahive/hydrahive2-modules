"""Isolierte Fixtures der 3D-Werkstatt: eigene Test-Datenbank und Workspaces unter TEST_ROOT, nie echte Daten."""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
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

MODULE_DIR = Path(__file__).resolve().parents[1]
CORE_SRC = MODULE_DIR.parents[1] / "hydrahive2" / "core" / "src"
for _path in (MODULE_DIR, CORE_SRC):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

os.environ.update({
    "HH_SECRET_KEY": "bild3d-test-secret-key",
    "HH_DISCORD_ENABLED": "0", "HH_WA_ENABLED": "0", "HH_AGENTLINK_URL": "", "HH_PG_MIRROR_DSN": "",
})
(TEST_ROOT / "data" / "agents").mkdir(parents=True, exist_ok=True)
(TEST_ROOT / "config").mkdir(parents=True, exist_ok=True)


@pytest.fixture(scope="session", autouse=True)
def _db():
    """Test-Datenbank anlegen und die Migration des Moduls einspielen."""
    from hydrahive.db import init_db
    from hydrahive.modules.migrations import apply_module_migrations

    init_db()
    apply_module_migrations("bild3d", MODULE_DIR / "migrations")
    yield


@pytest.fixture(autouse=True)
def _own_rows():
    """Nach jedem Test nur die Aufträge entfernen, die er selbst angelegt hat."""
    with only_own_rows("module_bild3d_jobs"):
        yield


@pytest.fixture(autouse=True)
def _no_backend_left_over():
    """Das eingerichtete Backend ist je Test frisch (Standard: keines)."""
    from backend import backends

    backends.set_backend(None)
    yield
    backends.set_backend(None)


@pytest.fixture
def workspace(tmp_path_factory) -> Path:
    """Ein Workspace unter TEST_ROOT (nicht unter /tmp des Nutzers) mit einem kleinen PNG."""
    import uuid

    from PIL import Image

    root = TEST_ROOT / "workspaces" / uuid.uuid4().hex
    root.mkdir(parents=True)
    Image.new("RGB", (16, 16), (200, 30, 30)).save(root / "bild.png")
    yield root
    remove_test_tree(root)


@pytest.fixture
def fake_clock(monkeypatch):
    """Steuerbare Uhr: `clock.now()` liefert `t[0]`; Test schiebt sie vor, ohne zu warten."""
    from backend import clock

    t = [1_000_000.0]
    monkeypatch.setattr(clock, "now", lambda: t[0])
    return t


@pytest.fixture
def bambu_device(tmp_path_factory):
    """Fake-Bambu-Gerät (MQTT+TLS, FTPS implizit) auf 127.0.0.1 mit einem frischen, selbstsignierten
    Zertifikat, in einem eigenen Thread/Loop (Testcode ruft weiter `asyncio.run()` je Aufruf wie bei
    `fake_comfyui`). Überspringt den Test mit klarer Meldung, wenn weder `cryptography` noch `openssl` da sind."""
    from fake_bambu_thread import CertUnavailable, FakeBambuThread

    cert_dir = tmp_path_factory.mktemp("bambu-cert")
    device = FakeBambuThread()
    try:
        device.start(cert_dir)
    except CertUnavailable as exc:
        pytest.skip(f"kein Zertifikat erzeugbar (cryptography/openssl fehlen): {exc}")
    yield device
    device.stop()


@pytest.fixture(autouse=True)
def _printer_loopback_for_tests(monkeypatch):
    """Das Fake-Gerät läuft auf 127.0.0.1 – im Betrieb ist Loopback gesperrt (net_guard.ALLOW_LOOPBACK=False)."""
    from backend.printer import net_guard

    monkeypatch.setattr(net_guard, "ALLOW_LOOPBACK", True)
