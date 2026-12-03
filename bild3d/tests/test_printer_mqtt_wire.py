"""MQTT-Paketformat (nur Encoding, kein Netz): Remaining-Length, Strings, CONNECT/SUBSCRIBE/PUBLISH."""
from __future__ import annotations

import asyncio

import pytest

from backend.printer import mqtt_wire as wire


@pytest.mark.parametrize("n", [0, 1, 127, 128, 16383, 16384, 2097151])
def test_remaining_length_hin_und_zurueck(n):
    encoded = wire.encode_remaining_length(n)

    class FakeReader:
        def __init__(self, data: bytes) -> None:
            self._data = data

        async def readexactly(self, count: int) -> bytes:
            chunk, self._data = self._data[:count], self._data[count:]
            return chunk

    decoded = asyncio.run(wire.read_remaining_length(FakeReader(encoded), max_bytes=10_000_000))
    assert decoded == n


def test_remaining_length_ueber_grenze_wirft():
    encoded = wire.encode_remaining_length(5000)

    class FakeReader:
        def __init__(self, data: bytes) -> None:
            self._data = data

        async def readexactly(self, count: int) -> bytes:
            chunk, self._data = self._data[:count], self._data[count:]
            return chunk

    with pytest.raises(wire.MqttWireError):
        asyncio.run(wire.read_remaining_length(FakeReader(encoded), max_bytes=100))


def test_string_hin_und_zurueck():
    data = wire.encode_string("device/ABC123/report")
    text, offset = wire.decode_string(data, 0)
    assert text == "device/ABC123/report" and offset == len(data)


def test_connect_enthaelt_nutzer_und_passwort():
    packet = wire.build_connect(client_id="c1", username="bblp", password="geheim123", keep_alive_s=30)
    assert packet[0] >> 4 == wire.CONNECT
    assert b"bblp" in packet and b"geheim123" in packet


def test_publish_und_parse_publish_roundtrip():
    packet = wire.build_publish("device/SN1/request", b'{"a":1}')
    first = packet[0]
    ptype, flags = first >> 4, first & 0x0F
    # Rumpf nach der variablen Längenangabe extrahieren (hier kurz genug für 1 Byte)
    body = packet[2:]
    topic, payload = wire.parse_publish(flags, body)
    assert ptype == wire.PUBLISH
    assert topic == "device/SN1/request"
    assert payload == b'{"a":1}'


def test_subscribe_hat_richtigen_header():
    packet = wire.build_subscribe(1, "device/SN1/report")
    assert packet[0] == (wire.SUBSCRIBE << 4) | 0x02


def test_pingreq_und_disconnect_sind_fest():
    assert wire.build_pingreq() == bytes([wire.PINGREQ << 4, 0])
    assert wire.build_disconnect() == bytes([wire.DISCONNECT << 4, 0])
