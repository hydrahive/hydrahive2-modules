"""Song-Format v2, Teil Automation: Kurven je Spur, Gruppe und Summe (SPEC-STUDIO.md §4, §6.8).

    Kurve  {"param": "gain_db", "on": true, "points": [{"tick": 0, "value": -6}, {"tick": 1920, "value": 0, "hold": true}]}

Zwischen zwei Punkten läuft der Wert gerade, bei Reglern mit einer Grenze über 0 (Frequenzen, Zeiten, Verhältnisse)
logarithmisch, wie der Regler selbst. Mit ``hold`` bleibt er bis zum nächsten Punkt stehen. Vor dem ersten gilt der erste Wert,
nach dem letzten der letzte. Ist ``on`` aus, gilt der Regler. Namen und Grenzen folgen den Reglern selbst und
stehen gleich in ``frontend/edit/automationModel.ts``; beide Seiten vergleichen sich mit ``automationParams.fixture.json``.
"""
from __future__ import annotations

from typing import Annotated, Any, Literal, TypedDict

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, StrictBool, model_validator

from .song_model_base import FastList, Tick
from .song_model_fx import SEND_NAMES, SHARE, Effects

GAIN_DB = (-60, 24)
PAN = (-1, 1)
MAX_CURVE_POINTS = 10_000
MAX_AUTOMATION_POINTS = 50_000     # je Song, alle Kurven zusammen
FORM = ("param", "on", "points")


def _numbers(model: type[BaseModel], prefix: str) -> dict[str, tuple[float, float]]:
    """Alle Zahlen eines Effekts mit ihren Grenzen, Bänder des EQ eine Ebene tiefer"""
    out: dict[str, tuple[float, float]] = {}
    for name, field in model.model_fields.items():
        if isinstance(field.annotation, type) and issubclass(field.annotation, BaseModel):
            out |= _numbers(field.annotation, f"{prefix}.{name}")
        elif field.annotation is float:
            low = next(m.ge for m in field.metadata if hasattr(m, "ge"))
            out[f"{prefix}.{name}"] = (low, next(m.le for m in field.metadata if hasattr(m, "le")))
    return out


PARAMS: dict[str, tuple[float, float]] = {
    "gain_db": GAIN_DB, "pan": PAN, **{f"sends.{name}": SHARE for name in SEND_NAMES}, **_numbers(Effects, "effects")}


class _Point(TypedDict):
    tick: Tick
    value: float


class AutomationPoint(_Point, total=False):
    hold: StrictBool


def _german(number: float) -> str:
    return f"{number:,}".replace(",", ".")


class Curve(BaseModel):
    model_config = ConfigDict(extra="ignore")
    param: str
    on: StrictBool
    points: FastList[AutomationPoint]

    @model_validator(mode="before")
    @classmethod
    def _count_first(cls, data: Any) -> Any:
        points = data.get("points") if isinstance(data, dict) else None
        if isinstance(points, list) and len(points) > MAX_CURVE_POINTS:
            raise ValueError(f"Zu viele Punkte in einer Automations-Kurve: {_german(len(points))} (höchstens {_german(MAX_CURVE_POINTS)})")
        return data

    @model_validator(mode="after")
    def _check(self) -> "Curve":
        if self.param not in PARAMS:
            raise ValueError(f"Diesen Regler kann eine Automations-Kurve nicht bewegen: {self.param[:80]}")
        if not self.points:
            raise ValueError(f"Die Automations-Kurve für {self.param} hat keinen Punkt")
        low, high = PARAMS[self.param]
        before = -1
        for p in self.points:
            if not low <= p["value"] <= high:            # auch NaN fällt hier durch
                raise ValueError(f"Automation {self.param}, Tick {p['tick']}: Der Wert muss zwischen {low} und {high} liegen")
            if p["tick"] <= before:
                raise ValueError(f"Automation {self.param}: Die Punkte müssen aufsteigend sein, ohne doppelte Ticks")
            before = p["tick"]
            if not p.get("hold", True):
                del p["hold"]            # steht nur da, wenn es gilt
        return self


def without_foreign(curves: Any) -> Any:
    """Bis Paket J war ``automation`` eine freie Liste ohne Wirkung. Einträge, denen ``param``, ``on`` oder ``points`` fehlt,
    stammen von dort und fallen weg. Alles andere wird geprüft: Ein Tippfehler soll keine Kurve verschlucken."""
    if not isinstance(curves, list):
        return curves
    kept = [c for c in curves if not isinstance(c, dict) or all(k in c for k in FORM)]
    return curves if len(kept) == len(curves) else kept


def _one_each(curves: list[Curve]) -> list[Curve]:
    names = [c.param for c in curves]
    if len(set(names)) < len(names):
        raise ValueError(f"Zwei Automations-Kurven bewegen denselben Regler: {next(n for n in names if names.count(n) > 1)}")
    return curves


class MasterCurve(Curve):
    param: Literal["gain_db"]


Curves = Annotated[FastList[Curve], BeforeValidator(without_foreign), AfterValidator(_one_each)]
MasterCurves = Annotated[FastList[MasterCurve], BeforeValidator(without_foreign), AfterValidator(_one_each)]


def count_points(owner: Any) -> int:
    """Punkte aller Kurven einer Spur, Gruppe oder der Summe; 0, wenn die Form nicht stimmt"""
    curves = owner.get("automation") if isinstance(owner, dict) else None
    points = [c.get("points") for c in curves if isinstance(c, dict)] if isinstance(curves, list) else []
    return sum(len(p) for p in points if isinstance(p, list))
