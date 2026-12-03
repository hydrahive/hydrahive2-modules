"""REST der 3D-Werkstatt (`backend/routes.py`): Auftrag anlegen (S0) – `POST .../jobs` (JSON + Upload) und `GET .../images`.

Muster und Fixtures wie in `tests/test_routes.py` (eigener `world`, eigene Nutzer/Projekte je Test unter TEST_ROOT,
Router mit der echten Freigabe-Prüfung eingehängt). Das Fake-Backend kommt wie in `tests/test_tools.py` aus
`backend.fake_backend.FakeBackend`.
"""
from __future__ import annotations

import io
import json
import os
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import backends, image_list, store, upload
from backend.fake_backend import FakeBackend
from conftest import TEST_ROOT, remove_test_tree
from hydrahive.access import capabilities
from hydrahive.api.middleware import users
from hydrahive.modules.manifest import ModuleManifest

MODULE_DIR = Path(__file__).resolve().parents[1]
PREFIX = "/api/modules/bild3d"


@pytest.fixture(scope="module", autouse=True)
def _mounted():
    from hydrahive.api import main
    from backend.routes import router

    main.app.include_router(router, prefix=PREFIX)
    yield


@pytest.fixture(autouse=True)
def _catalog(monkeypatch):
    catalog = capabilities.Catalog.with_core()
    catalog.register_module(ModuleManifest.load(MODULE_DIR / "manifest.json"))
    monkeypatch.setattr(capabilities, "CATALOG", catalog)


@pytest.fixture
def client(_db):
    from contextlib import asynccontextmanager

    from fastapi import FastAPI

    from hydrahive.api import main

    @asynccontextmanager
    async def minimal_lifespan(app: FastAPI):
        from hydrahive.settings import settings
        settings.ensure_dirs()
        yield

    original = main.app.router.lifespan_context
    main.app.router.lifespan_context = minimal_lifespan
    with TestClient(main.app) as c:
        yield c
    main.app.router.lifespan_context = original


@pytest.fixture
def fake():
    """Eingerichtetes Fake-Backend (wie in test_tools.py); ohne diese Fixture bleibt `backends.current()` `None`."""
    backend = FakeBackend(steps=2)
    backends.set_backend(backend)
    return backend


def _user(role: str) -> dict:
    name = f"b3dc-{role}-{uuid.uuid4().hex[:8]}"
    users.create(name, "testpass123", role)
    return {"name": name, "id": users.get_by_username(name)["user_id"]}


def _login(client, user: dict) -> dict:
    r = client.post("/api/auth/login", json={"username": user["name"], "password": "testpass123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _project(member: str) -> tuple[str, Path]:
    from hydrahive.projects._paths import ensure_workspace
    from hydrahive.settings import settings

    pid = f"b3dc-proj-{uuid.uuid4().hex[:10]}"
    pdir = settings.data_dir / "projects" / pid
    pdir.mkdir(parents=True)
    (pdir / "config.json").write_text(json.dumps({"id": pid, "name": pid, "members": [member], "created_by": member}))
    return pid, ensure_workspace(pid).resolve()


@pytest.fixture
def world(client):
    """Admin mit Projekt, zweiter Admin mit eigenem Projekt, normaler Nutzer (NICHT Mitglied)."""
    admin, admin2, normal = _user("admin"), _user("admin"), _user("user")
    pid, ws = _project(admin["name"])
    pid2, ws2 = _project(admin2["name"])
    w = {"admin": admin, "admin2": admin2, "normal": normal, "pid": pid, "ws": ws, "pid2": pid2, "ws2": ws2,
         "h": _login(client, admin), "h2": _login(client, admin2), "hn": _login(client, normal)}
    yield w
    for root in (ws, ws2):
        remove_test_tree(root)


def jobs_url(world, pid: str | None = None) -> str:
    return f"{PREFIX}/projects/{pid or world['pid']}/jobs"


def images_url(world, pid: str | None = None) -> str:
    return f"{PREFIX}/projects/{pid or world['pid']}/images"


def _png_bytes(color=(200, 30, 30)) -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (16, 16), color).save(buf, format="PNG")
    return buf.getvalue()


def _uploads_dir(ws: Path) -> Path:
    return ws / "bild3d" / "uploads"


def _uploaded_files(ws: Path) -> list[Path]:
    d = _uploads_dir(ws)
    return list(d.glob("*")) if d.is_dir() else []


# ---------- Anlegen per JSON (Pfad im Workspace) ----------

def test_json_mit_pfad_legt_auftrag_an_und_er_erscheint_in_der_liste(client, world, fake):
    (world["ws"] / "bild.png").write_bytes(_png_bytes())
    r = client.post(jobs_url(world), headers=world["h"], json={"image": "bild.png"})
    assert r.status_code == 200, r.text
    job_id = r.json()["job_id"]
    rows = client.get(jobs_url(world), headers=world["h"]).json()
    assert job_id in {row["id"] for row in rows}


def test_ohne_freigabe_ist_403(client, world, fake):
    (world["ws"] / "bild.png").write_bytes(_png_bytes())
    r = client.post(jobs_url(world), headers=world["hn"], json={"image": "bild.png"})
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "capability_denied"


def test_fremdes_projekt_ist_404(client, world, fake):
    (world["ws"] / "bild.png").write_bytes(_png_bytes())
    r = client.post(jobs_url(world), headers=world["h2"], json={"image": "bild.png"})
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "project_not_found"


def test_dotdot_im_pfad_wird_abgelehnt(client, world, fake):
    r = client.post(jobs_url(world), headers=world["h"], json={"image": "../x.png"})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "bild3d_bad_path"


def test_symlink_auf_datei_ausserhalb_wird_abgelehnt(client, world, fake):
    secret = TEST_ROOT / f"geheim-{uuid.uuid4().hex}.png"
    secret.write_bytes(_png_bytes())
    (world["ws"] / "link.png").symlink_to(secret)
    r = client.post(jobs_url(world), headers=world["h"], json={"image": "link.png"})
    secret.unlink()
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "bild3d_bad_path"


# ---------- Anlegen per Upload (multipart) ----------

def test_upload_legt_datei_unter_bild3d_uploads_mit_uuid_praefix_an(client, world, fake):
    r = client.post(jobs_url(world), headers=world["h"], files={"file": ("mein-bild.png", _png_bytes(), "image/png")})
    assert r.status_code == 200, r.text
    job_id = r.json()["job_id"]
    files = _uploaded_files(world["ws"])
    assert len(files) == 1
    name = files[0].name
    assert name.endswith("-mein-bild.png") and len(name.split("-", 1)[0]) == 32          # <uuid-hex>-mein-bild.png
    rows = client.get(jobs_url(world), headers=world["h"]).json()
    assert job_id in {row["id"] for row in rows}


def test_upload_kein_bild_wird_abgelehnt_und_keine_datei_bleibt(client, world, fake):
    r = client.post(jobs_url(world), headers=world["h"], files={"file": ("text.png", b"das ist kein bild", "image/png")})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "bild3d_bad_image"
    assert _uploaded_files(world["ws"]) == []


def test_upload_ueber_20mb_per_content_length_header_wird_abgelehnt(client, world, fake):
    r = client.post(
        jobs_url(world), headers={**world["h"], "content-length": str(upload.MAX_UPLOAD_BYTES + 10_000_000)},
        files={"file": ("bild.png", _png_bytes(), "image/png")},
    )
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "bild3d_bad_image"
    assert not _uploads_dir(world["ws"]).is_dir()                                       # kein Dateizugriff versucht


def test_upload_ueber_20mb_im_stream_wird_abgelehnt_und_keine_datei_bleibt(client, world, fake):
    too_big = b"\x00" * (upload.MAX_UPLOAD_BYTES + 1024)
    r = client.post(jobs_url(world), headers=world["h"], files={"file": ("riesig.png", too_big, "image/png")})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "bild3d_bad_image"
    assert _uploaded_files(world["ws"]) == []


def test_warteschlange_voll_upload_wird_wieder_geloescht(client, world, fake):
    from backend.tools import MAX_ACTIVE_PER_USER

    for _ in range(MAX_ACTIVE_PER_USER):
        store.create(
            user_id=world["admin"]["id"], username=world["admin"]["name"], workspace=str(world["ws"]), backend="fake",
            image="bild.png", views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast",
            name="voll", timeout_s=1800,
        )
    r = client.post(jobs_url(world), headers=world["h"], files={"file": ("neu.png", _png_bytes(), "image/png")})
    assert r.status_code == 429
    assert r.json()["detail"]["code"] == "bild3d_queue_full"
    assert _uploaded_files(world["ws"]) == []


def test_ohne_backend_503_und_kein_uploads_ordner(client, world):
    r = client.post(jobs_url(world), headers=world["h"], files={"file": ("bild.png", _png_bytes(), "image/png")})
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "bild3d_no_backend"
    assert not _uploads_dir(world["ws"]).is_dir()


def test_formfelder_landen_im_auftrag(client, world, fake):
    r = client.post(
        jobs_url(world), headers=world["h"],
        files={"file": ("bild.png", _png_bytes(), "image/png")},
        data={"height_m": "2.5", "max_triangles": "12345", "quality": "good"},
    )
    assert r.status_code == 200, r.text
    job = store.get(r.json()["job_id"])
    assert job["height_m"] == 2.5 and job["max_triangles"] == 12345 and job["quality"] == "good"


def test_ungueltige_quality_wird_abgelehnt_und_datei_entfernt(client, world, fake):
    r = client.post(
        jobs_url(world), headers=world["h"],
        files={"file": ("bild.png", _png_bytes(), "image/png")}, data={"quality": "ultra"},
    )
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "bild3d_bad_input"
    assert _uploaded_files(world["ws"]) == []


# ---------- Bildliste (GET .../images) ----------

def test_bildliste_findet_png_jpg_webp_und_ignoriert_versteckte_ordner_und_symlinks(client, world):
    ws = world["ws"]
    (ws / "a.png").write_bytes(_png_bytes())
    (ws / "b.JPG").write_bytes(b"\xff\xd8\xff" + b"\x00" * 10)
    (ws / "c.webp").write_bytes(b"RIFF" + b"\x00\x00\x00\x00" + b"WEBP" + b"\x00" * 10)
    (ws / ".hidden").mkdir()
    (ws / ".hidden" / "geheim.png").write_bytes(_png_bytes())
    (ws / ".dotfile.png").write_bytes(_png_bytes())
    outside = TEST_ROOT / f"aussen-{uuid.uuid4().hex}"
    outside.mkdir()
    (outside / "aussen.png").write_bytes(_png_bytes())
    (ws / "link.png").symlink_to(outside / "aussen.png")
    (ws / "linkdir").symlink_to(outside, target_is_directory=True)

    rows = client.get(images_url(world), headers=world["h"]).json()
    paths = {r["path"] for r in rows}
    remove_test_tree(outside)

    assert paths == {"a.png", "b.JPG", "c.webp"}


def test_bildliste_begrenzt_die_treffer(client, world, monkeypatch):
    monkeypatch.setattr(image_list, "MAX_RESULTS", 2)
    ws = world["ws"]
    now = 1_000_000.0
    for i in range(4):
        path = ws / f"bild-{i}.png"
        path.write_bytes(_png_bytes())
        os.utime(path, (now + i, now + i))                            # steigende mtime: bild-3 ist am neuesten
    rows = client.get(images_url(world), headers=world["h"]).json()
    assert len(rows) == 2
    assert {r["path"] for r in rows} == {"bild-3.png", "bild-2.png"}


# ---------- Manifest (Version) ----------

def test_manifest_version_mindestens_0_3_0():
    """S0 hob auf 0.3.0; spätere Etappen heben weiter (die CI prüft das Anheben selbst, check_version_bump.py)."""
    manifest = json.loads((MODULE_DIR / "manifest.json").read_text())
    assert tuple(int(x) for x in manifest["version"].split(".")) >= (0, 3, 0)
