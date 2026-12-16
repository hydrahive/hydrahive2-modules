"""Security-Review f9e16062 zu PR #520: Vor-Druck-Prüfung bleibt bei kaputten/feindseligen 3MF rot statt abzustürzen.

S1: CRC gekippt, Verschlüsselungs-Flag, unbekannte Kompression -> `check_bytes` liefert ok=False + Problemtext, kein Raise.
S2: `_FILAMENT` linear (Muster begrenzt + slice_info gedeckelt): 20000x `<filament ` in < 0,5 s, keine Filamente.
S3: `patch_model_id` streamt; Summe der Größen > Limit -> BadSliceFile, ohne irgendeinen Eintrag zu lesen.
K3: `addr_id=True` ist kein Hotend-Platz.
"""
from __future__ import annotations

import io
import struct
import time
import zipfile

import pytest
from precheck_fixtures import report, slice_3mf

from backend.printer import precheck


def _local_header_offset(data: bytes, name: str) -> int:
    return zipfile.ZipFile(io.BytesIO(data)).getinfo(name).header_offset


def _flip_crc(data: bytes, name: str) -> bytes:
    """CRC im lokalen Header UND im Zentralverzeichnis kippen -> z.read() wirft BadZipFile (Bad CRC-32)."""
    buf = bytearray(data)
    info = zipfile.ZipFile(io.BytesIO(data)).getinfo(name)
    bad = struct.pack("<I", info.CRC ^ 0xFFFFFFFF)
    buf[info.header_offset + 14:info.header_offset + 18] = bad
    pos = 0
    while (pos := data.find(b"PK\x01\x02", pos)) != -1:
        n_len = struct.unpack_from("<H", data, pos + 28)[0]
        if data[pos + 46:pos + 46 + n_len] == name.encode():
            buf[pos + 16:pos + 20] = bad
        pos += 4
    return bytes(buf)


def _set_flag(data: bytes, name: str, flag: int) -> bytes:
    """Allgemeines Bit-Flag in lokalem Header und Zentralverzeichnis setzen (0x1 = verschlüsselt)."""
    buf = bytearray(data)
    off = _local_header_offset(data, name)
    struct.pack_into("<H", buf, off + 6, struct.unpack_from("<H", data, off + 6)[0] | flag)
    pos = 0
    while (pos := data.find(b"PK\x01\x02", pos)) != -1:
        n_len = struct.unpack_from("<H", data, pos + 28)[0]
        if data[pos + 46:pos + 46 + n_len] == name.encode():
            struct.pack_into("<H", buf, pos + 8, struct.unpack_from("<H", data, pos + 8)[0] | flag)
        pos += 4
    return bytes(buf)


def _set_compress(data: bytes, name: str, method: int) -> bytes:
    buf = bytearray(data)
    off = _local_header_offset(data, name)
    struct.pack_into("<H", buf, off + 8, method)
    pos = 0
    while (pos := data.find(b"PK\x01\x02", pos)) != -1:
        n_len = struct.unpack_from("<H", data, pos + 28)[0]
        if data[pos + 46:pos + 46 + n_len] == name.encode():
            struct.pack_into("<H", buf, pos + 10, method)
        pos += 4
    return bytes(buf)


KAPUTT = {
    "crc_gekippt": lambda d: _flip_crc(d, precheck.SLICE_INFO),
    "verschluesselt": lambda d: _set_flag(d, precheck.SLICE_INFO, 0x1),
    "kompression_99": lambda d: _set_compress(d, precheck.SLICE_INFO, 99),
    "gcode_crc_gekippt": lambda d: _flip_crc(d, precheck.PLATE_GCODE),
    "gcode_kompression_99": lambda d: _set_compress(d, precheck.PLATE_GCODE, 99),
}


@pytest.mark.parametrize("kind", sorted(KAPUTT))
def test_s1_kaputte_zip_eintraege_sind_rot_ohne_absturz(kind):
    data = KAPUTT[kind](slice_3mf("gruen"))
    result = precheck.check_bytes(data, report())                       # darf nicht werfen
    assert result["ok"] is False
    assert len(result["problems"]) == 1 and "nicht lesbar" in result["problems"][0]
    assert result["ams_mapping"] == [] and result["ams_mapping2"] == []


@pytest.mark.parametrize("kind", ["crc_gekippt", "verschluesselt", "kompression_99"])
def test_s1_patch_model_id_wirft_nur_badslicefile(kind):
    data = KAPUTT[kind](slice_3mf("gruen", model_id="X1"))
    with pytest.raises(precheck.BadSliceFile):
        precheck.patch_model_id(data)


def test_s1_rohe_zipfehler_werden_umgewandelt(monkeypatch):
    """Auch Fehler, die sich nicht leicht als Datei bauen lassen (zlib, EOF, LargeZipFile), landen als BadSliceFile."""
    import zlib
    for exc in (zlib.error("x"), EOFError(), zipfile.LargeZipFile("x"), RuntimeError("x"), NotImplementedError("x")):
        def boom(*_a, _e=exc, **_k):
            raise _e
        monkeypatch.setattr(zipfile.ZipFile, "read", boom)
        result = precheck.check_bytes(slice_3mf("gruen"), report())
        assert result["ok"] is False and "nicht lesbar" in result["problems"][0], type(exc)
        monkeypatch.undo()


def test_s2_filament_regex_ist_linear():
    text = "<filament " * 20000
    start = time.perf_counter()
    found = precheck._FILAMENT.findall(text)
    took = time.perf_counter() - start
    assert found == [] and took < 0.5, took


def test_s2_slice_info_ueber_1_mib_ist_rot():
    assert precheck.MAX_SLICE_INFO_BYTES == 1024 * 1024
    big = slice_3mf("gruen")
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(big)) as src, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            body = src.read(item)
            if item.filename == precheck.SLICE_INFO:
                body += b" " * (1024 * 1024)
            dst.writestr(item, body)
    result = precheck.check_bytes(out.getvalue(), report())
    assert result["ok"] is False and "unplausibel groß" in result["problems"][0]


def test_s2_normale_filamente_werden_weiter_gefunden():
    info = precheck.read_3mf(slice_3mf("gruen"))
    assert len(info["filaments"]) >= 5


def test_s3_patch_summe_ueber_limit_liest_nichts(monkeypatch):
    data = slice_3mf("gruen", model_id="X1")
    reads = []
    monkeypatch.setattr(zipfile.ZipFile, "read", lambda *a, **k: reads.append(a) or b"")
    monkeypatch.setattr(zipfile.ZipFile, "open", lambda *a, **k: reads.append(a) or io.BytesIO(b""))
    monkeypatch.setattr(precheck, "MAX_PATCH_TOTAL_BYTES", 100)
    with pytest.raises(precheck.BadSliceFile, match="unplausibel groß"):
        precheck.patch_model_id(data)
    assert reads == []


def test_s3_patch_streamt_und_bleibt_byte_gleich():
    data = slice_3mf("gruen", model_id="X1")
    patched = precheck.patch_model_id(data)
    with zipfile.ZipFile(io.BytesIO(data)) as a, zipfile.ZipFile(io.BytesIO(patched)) as b:
        assert a.namelist() == b.namelist()
        for name in a.namelist():
            if name != precheck.SLICE_INFO:
                assert a.read(name) == b.read(name), name
    assert precheck.read_3mf(patched)["model_id"] == "N10" and precheck.read_3mf(patched)["md5_ok"] is True


def test_k3_addr_id_bool_ist_kein_hotend():
    raw = report()
    raw["print"]["device"]["nozzle"]["info"][1]["addr_id"] = True
    nozzles = precheck.hotends(raw)
    assert [h["nozzle"] for h in nozzles] == [1, 3, 4, 5, 6, 7, 8, 9]
