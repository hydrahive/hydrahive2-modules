"""Werkzeug für Tests mit untergeschobenen Verknüpfungen. Die „fremde“ Datei darf sich nie ändern."""
from __future__ import annotations

import os
import random
import sys

import pytest

_vor_dem_oeffnen: list = []          # (Dateiname, schreibend, Tat), höchstens einer


def _horcher(ereignis, args):
    """Läuft in Python unmittelbar vor jedem Öffnen, also im engsten Fenster, das es gibt."""
    if ereignis == "open" and _vor_dem_oeffnen and isinstance(args[0], (str, os.PathLike)):
        name, schreibend, tat = _vor_dem_oeffnen[0]
        if os.path.basename(args[0]).endswith(name) and schreibend == bool(args[2] & (os.O_WRONLY | os.O_RDWR)):
            _vor_dem_oeffnen.clear()
            tat(args[0])


sys.addaudithook(_horcher)


@pytest.fixture
def vor_dem_oeffnen():
    yield lambda name, tat, schreibend=False: _vor_dem_oeffnen.append((name, schreibend, tat))
    assert not _vor_dem_oeffnen, "die Datei wurde nie geöffnet"


@pytest.fixture(autouse=True)
def aufraeumen():
    yield
    _vor_dem_oeffnen.clear()


@pytest.fixture
def fremd(tmp_path):
    datei = tmp_path / "fremd"
    datei.write_bytes(random.Random(7).randbytes(144_000))
    inhalt = datei.read_bytes()
    yield datei
    assert datei.read_bytes() == inhalt, "die fremde Datei wurde verändert"


def verknuepfen(art, fremd, ort):
    ort.unlink(missing_ok=True)
    (ort.symlink_to if art == "symlink" else ort.hardlink_to)(fremd)
