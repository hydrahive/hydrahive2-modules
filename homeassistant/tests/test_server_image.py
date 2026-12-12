"""HAOS-Image laden: feste Quelle, SHA-256-Pruefung, kein Teil-Download im Cache."""
from __future__ import annotations

import hashlib
import lzma

import httpx
import pytest
from backend import server_image as img

PAYLOAD = b"qcow2-inhalt" * 1000
XZ = lzma.compress(PAYLOAD)
SHA = hashlib.sha256(XZ).hexdigest()


def _transport(body: bytes, status: int = 200):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, content=body)
    return httpx.MockTransport(handler)


@pytest.fixture
def pinned(monkeypatch):
    monkeypatch.setattr(img, "PINNED", img.Release(version="18.4", url=img.PINNED.url, sha256=SHA, size=len(XZ)))


def test_pinned_release_is_official_github_host():
    assert img.PINNED.url.startswith("https://github.com/home-assistant/operating-system/releases/download/")
    assert img.PINNED.url.endswith(".qcow2.xz")
    assert len(img.PINNED.sha256) == 64


def test_url_host_allowlist():
    assert img.url_allowed("https://github.com/home-assistant/operating-system/releases/download/18.4/x.qcow2.xz")
    assert not img.url_allowed("https://evil.example/x.qcow2.xz")
    assert not img.url_allowed("http://github.com/home-assistant/operating-system/x")
    assert not img.url_allowed("https://github.com.evil.example/home-assistant/operating-system/x")
    assert not img.url_allowed("https://github.com/other/repo/releases/download/1/x")


async def test_download_verifies_and_unpacks(pinned, tmp_path):
    out = await img.fetch_image(tmp_path, transport=_transport(XZ))
    assert out.read_bytes() == PAYLOAD
    assert not list(tmp_path.glob("*.part")) and not list(tmp_path.glob("*.xz"))


async def test_hash_mismatch_aborts_and_cleans(pinned, tmp_path):
    with pytest.raises(img.ImageError) as ei:
        await img.fetch_image(tmp_path, transport=_transport(XZ + b"x"))
    assert ei.value.code == "ha_image_hash_mismatch"
    assert list(tmp_path.iterdir()) == []


async def test_http_error(pinned, tmp_path):
    with pytest.raises(img.ImageError) as ei:
        await img.fetch_image(tmp_path, transport=_transport(b"", status=404))
    assert ei.value.code == "ha_image_download_failed"
    assert list(tmp_path.iterdir()) == []


async def test_cached_image_reused(pinned, tmp_path):
    first = await img.fetch_image(tmp_path, transport=_transport(XZ))

    def boom(request):
        raise AssertionError("darf nicht erneut laden")
    again = await img.fetch_image(tmp_path, transport=httpx.MockTransport(boom))
    assert again == first


async def test_progress_callback(pinned, tmp_path):
    seen: list[int] = []
    await img.fetch_image(tmp_path, transport=_transport(XZ), on_progress=seen.append)
    assert seen and seen[-1] == 100
