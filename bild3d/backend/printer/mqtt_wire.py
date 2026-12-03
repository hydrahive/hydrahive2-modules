"""MQTT-3.1.1-Paketformat: nur das Encoding/Decoding, keine Verbindung (siehe `mqtt.py`).

Minimal für unseren Zweck: CONNECT/CONNACK, SUBSCRIBE/SUBACK, PUBLISH, PINGREQ/PINGRESP, DISCONNECT.
QoS 0 reicht für `report`/`request` (OpenBambuAPI nennt QoS 1 für `pause`/`resume`/`stop` nur als Vorrang-
Hinweis, nicht als Pflicht für die Zustellung) -- siehe Zieldokument/Bericht, Punkt „selbst getroffene
Entscheidung“.
"""
from __future__ import annotations

import struct

CONNECT, CONNACK, PUBLISH, PUBACK, SUBSCRIBE, SUBACK = 1, 2, 3, 4, 8, 9
PINGREQ, PINGRESP, DISCONNECT = 12, 13, 14

CONNACK_OK = 0x00
CONNACK_TEXT = {
    0x00: "angenommen", 0x01: "falsche Protokollversion", 0x02: "Client-ID abgelehnt",
    0x03: "Server nicht verfügbar", 0x04: "Nutzername/Passwort falsch", 0x05: "nicht autorisiert",
}


class MqttWireError(Exception):
    """Das Paket ist kaputt oder überschreitet die Grenzen -- nie den rohen Byte-Inhalt im Text."""


def encode_remaining_length(n: int) -> bytes:
    if n < 0:
        raise MqttWireError("negative Länge")
    out = bytearray()
    while True:
        byte = n % 128
        n //= 128
        if n > 0:
            byte |= 0x80
        out.append(byte)
        if n == 0:
            break
    return bytes(out)


async def read_remaining_length(reader, max_bytes: int) -> int:
    """Liest die variable Längenangabe (bis zu 4 Bytes); wirft bei Überschreitung von `max_bytes`."""
    multiplier, value = 1, 0
    for _ in range(4):
        byte = (await reader.readexactly(1))[0]
        value += (byte & 0x7F) * multiplier
        if not (byte & 0x80):
            if value > max_bytes:
                raise MqttWireError("Paket überschreitet die Größengrenze")
            return value
        multiplier *= 128
    raise MqttWireError("ungültige Längenangabe")


def encode_string(text: str) -> bytes:
    data = text.encode("utf-8")
    if len(data) > 0xFFFF:
        raise MqttWireError("Text zu lang für MQTT")
    return struct.pack(">H", len(data)) + data


def decode_string(buf: bytes, offset: int) -> tuple[str, int]:
    if offset + 2 > len(buf):
        raise MqttWireError("Paket zu kurz")
    (length,) = struct.unpack(">H", buf[offset:offset + 2])
    offset += 2
    if offset + length > len(buf):
        raise MqttWireError("Paket zu kurz")
    return buf[offset:offset + length].decode("utf-8", errors="replace"), offset + length


def build_connect(*, client_id: str, username: str, password: str, keep_alive_s: int) -> bytes:
    flags = 0b1100_0010  # clean session, username, password
    variable = (
        encode_string("MQTT") + bytes([4]) + bytes([flags]) + struct.pack(">H", keep_alive_s)
    )
    payload = encode_string(client_id) + encode_string(username) + encode_string(password)
    body = variable + payload
    return bytes([CONNECT << 4]) + encode_remaining_length(len(body)) + body


def build_subscribe(packet_id: int, topic: str, qos: int = 0) -> bytes:
    body = struct.pack(">H", packet_id) + encode_string(topic) + bytes([qos])
    return bytes([(SUBSCRIBE << 4) | 0x02]) + encode_remaining_length(len(body)) + body


def build_publish(topic: str, payload: bytes, *, qos: int = 0, packet_id: int = 0) -> bytes:
    header = (PUBLISH << 4) | ((qos & 0x03) << 1)
    body = encode_string(topic)
    if qos:
        body += struct.pack(">H", packet_id)
    body += payload
    return bytes([header]) + encode_remaining_length(len(body)) + body


def build_pingreq() -> bytes:
    return bytes([PINGREQ << 4, 0])


def build_disconnect() -> bytes:
    return bytes([DISCONNECT << 4, 0])


def parse_publish(flags: int, body: bytes) -> tuple[str, bytes]:
    """(topic, payload) aus dem Rumpf eines PUBLISH-Pakets; QoS>0-Paket-ID wird übersprungen."""
    qos = (flags >> 1) & 0x03
    topic, offset = decode_string(body, 0)
    if qos:
        offset += 2
    return topic, body[offset:]
