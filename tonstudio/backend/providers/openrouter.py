"""Musik über OpenRouter (Lyria). Entscheidung Till 11.10.: externe Anbieter nur über OpenRouter.

- Modelle live aus ``/api/v1/models`` (Kern: ``list_audio_models``, Ausgabe ``audio``). Sprach-Modelle (gpt-audio)
  sind keine Musik und werden ausgefiltert. Unbekannte Musik-Modelle erscheinen automatisch, aber ohne behauptete
  Fähigkeiten (SPEC §5.6).
- Aufruf wie ``hydrahive.tools.generate_music``: Chat-Completions mit ``modalities: [text, audio]``, SSE-Stream.
  Lyria liefert Audio als EINE mehrere MB große Zeile; deshalb Bytes selbst an ``\\n`` trennen (wie
  ``read_audio_sse`` im Kern). Zusätzlich wird ``delta.content`` gesammelt – der Kern-Parser verwirft ihn, das
  Tonstudio braucht ihn für den zurückgelieferten Liedtext (M3).
"""
from __future__ import annotations

import base64
import binascii
import logging
import time

import httpx

from hydrahive.tools._openrouter_media import openrouter_key

from ..prompt import MusicRequest, build_prompt
from ._base import MusicModel, MusicResult, ProviderError
from ._sse import StreamResult, read_stream

logger = logging.getLogger(__name__)

_URL = "https://openrouter.ai/api/v1/chat/completions"
_TIMEOUT = 300.0
_NOT_MUSIC = ("openai/gpt-audio",)          # Sprach-Ausgabe, keine Musik

# Bekannte Fähigkeiten (Quellen: OpenRouter /models input text+image; Google Lyria-Doku; Stand 11.10.2026).
_KNOWN: dict[str, dict] = {
    "google/lyria-4": dict(lyrics=True, audio_ref=True, max_seconds=307,
                           notes=["macht aus einer Vorlage ohne Gesang eine fertige Aufnahme"]),
    "google/lyria-3-pro-preview": dict(lyrics=True, image_ref=True, max_seconds=180,
                                       notes=["ganze Stücke, ca. 2:30–3:00 (gemessen Juni 2026)"]),
    "google/lyria-3-clip-preview": dict(lyrics=True, image_ref=True, max_seconds=30,
                                        notes=["kurze Clips, immer ca. 30 s"]),
}
_MODELS_URL = "https://openrouter.ai/api/v1/models?output_modalities=audio"
_MODELS_TTL = 300.0
_cache: tuple[float, list[dict]] | None = None


async def _live_audio_models() -> list[dict]:
    """Wie ``list_audio_models`` im Kern, aber mit Preis: Den lässt der Kern weg."""
    global _cache
    if _cache and time.monotonic() - _cache[0] < _MODELS_TTL:
        return _cache[1]
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(_MODELS_URL)
        resp.raise_for_status()
        found = resp.json().get("data", [])
    _cache = (time.monotonic(), found)
    return found


def _price(entry: dict) -> float | None:
    """Dollar je Anfrage. Die Musik-Modelle rechnen je Song ab, nicht nach Tokens."""
    try:
        price = float((entry.get("pricing") or {}).get("request") or 0)
    except (TypeError, ValueError):
        return None
    return price if price > 0 else None


def _model(entry: dict) -> MusicModel:
    mid = entry["id"]
    known = _KNOWN.get(mid, {})
    price = _price(entry)
    note = f"{price:.2f} $ je Anfrage".replace(".", ",", 1) if price else "Kosten unbekannt"
    return MusicModel(id=mid, name=entry.get("name") or mid, backend="openrouter", price_note=note, price_usd=price,
                      license_note="Bedingungen des Modell-Anbieters (über OpenRouter)", **known)


class OpenRouterBackend:
    name = "openrouter"

    async def list_models(self) -> list[MusicModel]:
        try:
            live = await _live_audio_models()
        except Exception:                       # noqa: BLE001 – ohne Netz: bekannte Modelle trotzdem zeigen
            live = [{"id": k, "name": k} for k in _KNOWN]
        return [_model(e) for e in live if e.get("id") and not e["id"].startswith(_NOT_MUSIC)]

    async def generate(self, model_id: str, req: MusicRequest) -> MusicResult:
        prompt = build_prompt(req)
        return await self._run(model_id, prompt, prompt)

    async def arrange(self, model_id: str, prompt: str, template_mp3: bytes) -> MusicResult:
        """Wie ``generate``, mit einer Aufnahme als Vorlage. Der Prompt geht unverändert hinaus."""
        data = base64.b64encode(template_mp3).decode("ascii")
        return await self._run(model_id, prompt, [
            {"type": "text", "text": prompt}, {"type": "input_audio", "input_audio": {"data": data, "format": "mp3"}}])

    async def _run(self, model_id: str, prompt: str, content: str | list[dict]) -> MusicResult:
        key = openrouter_key()
        if not key:
            raise ProviderError("Kein OpenRouter-Schlüssel eingerichtet (Einstellungen → KI-Modelle).", "no_key")
        payload = {"model": model_id, "messages": [{"role": "user", "content": content}],
                   "modalities": ["text", "audio"], "audio": {"format": "mp3"}, "stream": True}
        res = await self._call(key, model_id, payload)
        if _empty_other(res):
            # Till 11.10.: Lyria liefert manchmal ohne Grund keinen Track (finish=stop, native=OTHER) → EINMAL neu.
            logger.info("tonstudio openrouter %s leer mit OTHER (%s) – zweiter Versuch", model_id, res.summary())
            res = await self._call(key, model_id, payload)
            if _empty_other(res):
                res.attempts = 2
        return _finish(model_id, prompt, res)

    async def _call(self, key: str, model_id: str, payload: dict) -> StreamResult:
        try:
            async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
                async with client.stream("POST", _URL, json=payload,
                                         headers={"Authorization": f"Bearer {key}",
                                                  "Content-Type": "application/json"}) as resp:
                    if resp.status_code >= 400:
                        body = (await resp.aread()).decode("utf-8", "replace")[:300]
                        logger.warning("tonstudio openrouter %s HTTP %s: %s", model_id, resp.status_code, body)
                        raise ProviderError(f"OpenRouter antwortete {resp.status_code}: {body}", _http_code(resp.status_code, body))
                    return await read_stream(resp)
        except httpx.HTTPError as e:
            logger.warning("tonstudio openrouter %s Netzwerkfehler: %s", model_id, type(e).__name__)
            code = "timeout" if isinstance(e, httpx.TimeoutException) else "failed"
            raise ProviderError(f"Netzwerkfehler bei OpenRouter: {type(e).__name__}", code) from e


def _http_code(status: int, body: str) -> str:
    if "prohibited_content" in body.lower():
        return "prohibited"
    return "credit" if status == 402 else "failed"


def _empty_other(res: StreamResult) -> bool:
    """Nur der belegte Zufallsfall: sauber beendet, kein Fehler, kein Audio, Grund OTHER. Gesperrte Prompts
    (error im Stream) und andere Leer-Antworten werden NICHT wiederholt."""
    return not res.audio and not res.errors and res.done and res.native_finish.upper() == "OTHER"


def _finish(model_id: str, prompt: str, res: StreamResult) -> MusicResult:
    """Stream-Ergebnis prüfen. Jeder Fehlschlag wird mit Generierungs-ID protokolliert (nachvollziehbar bei
    OpenRouter) und nennt in der Meldung, was statt Audio kam."""
    info = res.summary()
    if res.native_finish.upper() == "RECITATION":
        logger.warning("tonstudio openrouter %s abgelehnt (%s)", model_id, info)
        raise ProviderError(f"Abgelehnt: klingt zu sehr nach einem bekannten Stück. ({info})", "recitation")
    if res.errors:
        logger.warning("tonstudio openrouter %s Fehler im Stream (%s): %s", model_id, info, res.errors)
        raise ProviderError(f"OpenRouter meldet einen Fehler: {'; '.join(res.errors)[:300]} ({info})",
                            _http_code(0, " ".join([*res.errors, res.native_finish])))
    if not res.audio:
        logger.warning("tonstudio openrouter %s ohne Audio (%s), Text: %r", model_id, info, res.text_head())
        tries = f"{res.attempts} Versuche, " if res.attempts > 1 else ""
        raise ProviderError(f"Keine Audio-Daten erhalten – bitte noch einmal versuchen. ({tries}{info})",
                            "prohibited" if "PROHIBITED" in res.native_finish.upper() else "empty")
    if not res.done:
        logger.warning("tonstudio openrouter %s Stream abgebrochen (%s)", model_id, info)
        raise ProviderError(f"Antwort vorzeitig abgebrochen – bitte noch einmal versuchen. ({info})")
    try:
        raw = base64.b64decode("".join(res.audio), validate=True)
    except (ValueError, binascii.Error) as e:
        logger.warning("tonstudio openrouter %s Audio nicht lesbar (%s)", model_id, info)
        raise ProviderError(f"Audio-Daten nicht lesbar. ({info})") from e
    logger.info("tonstudio openrouter %s ok (%s), %d Bytes", model_id, info, len(raw))
    return MusicResult(audio=raw, ext="mp3", text="".join(res.text).strip(), prompt=prompt)
