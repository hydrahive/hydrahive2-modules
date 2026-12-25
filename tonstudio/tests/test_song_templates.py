"""S6: Die mitgelieferten Song-Vorlagen gehen durch dieselbe Prüfung wie jeder Song. ``song_templates.json`` ist der gebaute Stand aus
dem Browser, ``frontend/templates/templates.test.ts`` vergleicht ihn."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend import songs
from conftest import MOD_PREFIX, PROJECT_ID

pytestmark = pytest.mark.usefixtures("client")
TEMPLATES = json.loads((Path(__file__).parent / "song_templates.json").read_text("utf-8"))


def test_six_templates_and_an_example():
    assert set(TEMPLATES) == {"rock", "synthwave", "ballad", "house", "hiphop", "folk", "example"}


@pytest.mark.parametrize("name", TEMPLATES)
def test_the_server_keeps_every_field(name):
    draft = TEMPLATES[name]
    made = songs.create(PROJECT_ID, draft)
    stored = songs.get(PROJECT_ID, made["id"])
    # Nichts fällt weg, und nichts kommt dazu: Grundstellungen fehlen schon in der Vorlage.
    assert {k: stored[k] for k in draft} == draft
    assert set(stored) - set(draft) == {"id", "format", "format_version", "version", "created_at", "updated_at"}


def test_over_the_route(client, auth_headers):
    answer = client.post(f"{MOD_PREFIX}/projects/{PROJECT_ID}/songs", json=TEMPLATES["example"], headers=auth_headers)
    assert answer.status_code == 200 and answer.json()["tracks"] == TEMPLATES["example"]["tracks"]
