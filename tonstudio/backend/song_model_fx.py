"""Song-Format v2, Teil Effekte: Kette je Spur und Gruppe, Hall und Echo des Songs (SPEC-STUDIO.md §4, §6.8).

Was in Grundstellung steht, fehlt im gespeicherten Song. Grenzen und Grundwerte stehen gleich in
``frontend/edit/effectModel.ts``, tests/test_effects.py vergleicht beide.
"""
from __future__ import annotations

from typing import Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, SerializerFunctionWrapHandler, StrictBool, model_serializer

EchoNote = Literal["1/1", "1/2", "1/2d", "1/2t", "1/4", "1/4d", "1/4t", "1/8", "1/8d", "1/8t", "1/16", "1/16d", "1/16t"]
SEND_NAMES = ("reverb", "echo")
SHARE = (0, 1)


def _value(low: float, high: float, default: float) -> Any:
    return Field(default=default, ge=low, le=high)


class _Settings(BaseModel):
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)


class FilterFx(_Settings):
    on: StrictBool = False
    type: Literal["lowpass", "highpass", "bandpass"] = "lowpass"
    freq: float = _value(20, 20_000, 1_000)
    q: float = _value(0.1, 18, 0.71)


class _Shelf(_Settings):
    freq: float = _value(20, 20_000, 100)
    gain_db: float = _value(-18, 18, 0)


class LowBand(_Shelf):
    pass


class HighBand(_Shelf):
    freq: float = _value(20, 20_000, 8_000)


class LowMidBand(_Shelf):
    freq: float = _value(20, 20_000, 400)
    q: float = _value(0.1, 18, 1)


class HighMidBand(LowMidBand):
    freq: float = _value(20, 20_000, 2_500)


class EqFx(_Settings):
    on: StrictBool = False
    low: LowBand = Field(default_factory=LowBand)
    low_mid: LowMidBand = Field(default_factory=LowMidBand)
    high_mid: HighMidBand = Field(default_factory=HighMidBand)
    high: HighBand = Field(default_factory=HighBand)


class CompressorFx(_Settings):
    on: StrictBool = False
    threshold_db: float = _value(-60, 0, -24)
    ratio: float = _value(1, 20, 4)
    attack_ms: float = _value(0, 500, 10)
    release_ms: float = _value(10, 1_000, 150)
    gain_db: float = _value(0, 24, 0)


class DistortionFx(_Settings):
    on: StrictBool = False
    drive_db: float = _value(0, 40, 12)
    tone_hz: float = _value(500, 20_000, 8_000)
    mix: float = _value(0, 1, 1)
    gain_db: float = _value(-24, 12, 0)


class ChorusFx(_Settings):
    on: StrictBool = False
    rate_hz: float = _value(0.05, 8, 0.8)
    depth_ms: float = _value(0, 8, 3)
    mix: float = _value(0, 1, 0.5)


class ReverbFx(_Settings):
    length_s: float = _value(0.1, 10, 2)
    predelay_ms: float = _value(0, 250, 20)
    damping_hz: float = _value(500, 20_000, 6_000)
    gain_db: float = _value(-60, 24, 0)


class EchoFx(_Settings):
    note: EchoNote = "1/8"
    feedback: float = _value(0, 0.95, 0.35)            # ab 1 schaukelte es sich auf
    damping_hz: float = _value(500, 20_000, 4_000)
    ping_pong: StrictBool = False
    gain_db: float = _value(-60, 24, 0)


class _OnlyChanged(_Settings):
    @model_serializer(mode="wrap")
    def _without_defaults(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Ist alles in Grundstellung, bleibt ``{}``, und das Feld fehlt im Song."""
        out = handler(self)
        return {name: out[name] for name in type(self).model_fields if getattr(self, name) != type(getattr(self, name))()}


class Effects(_OnlyChanged):
    """Der Klang geht in dieser Reihenfolge hindurch, danach kommt der Fader."""
    filter: FilterFx = Field(default_factory=FilterFx)
    eq: EqFx = Field(default_factory=EqFx)
    compressor: CompressorFx = Field(default_factory=CompressorFx)
    distortion: DistortionFx = Field(default_factory=DistortionFx)
    chorus: ChorusFx = Field(default_factory=ChorusFx)


class Returns(_OnlyChanged):
    reverb: ReverbFx = Field(default_factory=ReverbFx)
    echo: EchoFx = Field(default_factory=EchoFx)


def _shares(sends: dict[str, float]) -> dict[str, float]:
    """Anteile für Hall und Echo, 0 bis 1. Eine 0 fehlt. Andere Namen aus älteren Songs bleiben, wie sie sind."""
    for name in SEND_NAMES:
        if not SHARE[0] <= sends.get(name, 0) <= SHARE[1]:
            raise ValueError(f"Der Anteil für {name} muss zwischen 0 und 1 liegen")
    return {name: share for name, share in sends.items() if share != 0 or name not in SEND_NAMES}


Shares = AfterValidator(_shares)
