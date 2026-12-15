"""Geocodificação no Brasil: Photon em IPv4, Nominatim se ele falhar."""

from __future__ import annotations

import logging
import os
import threading
import time
from typing import Any, Callable

import httpx

logger = logging.getLogger("radar.geocode")

USER_AGENT = "OverB2B/1.0 (https://b2b.overroi.app)"
URL_PHOTON = "https://photon.komoot.io/api/"
URL_NOMINATIM = "https://nominatim.openstreetmap.org/search"
_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_chamadas: list[float] = []
_ultimo_nominatim = 0.0
_trava_nominatim = threading.Lock()
TTL = 600
TIMEOUT = 8.0


def _limite() -> int:
    try:
        return max(1, int(os.environ.get("RADAR_GEOCODE_POR_MINUTO", "30")))
    except ValueError:
        return 30


def _cliente() -> httpx.Client:
    # Um transporte explícito ignora o proxy HTTPS configurado pelo ambiente.
    if any(os.getenv(k) for k in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy")):
        return httpx.Client(timeout=TIMEOUT)
    # 0.0.0.0 prende o socket em IPv4. Sem isso o httpx pode tentar AAAA sem rota.
    return httpx.Client(transport=httpx.HTTPTransport(local_address="0.0.0.0"), timeout=TIMEOUT)


def consultar_photon(q: str) -> dict[str, Any]:
    # Photon só aceita default, de, en e fr. lang=pt responde 400.
    with _cliente() as cliente:
        resposta = cliente.get(
            URL_PHOTON,
            params={"q": q, "lang": "default", "limit": 8, "lat": -14.2, "lon": -51.9},
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )
        resposta.raise_for_status()
        corpo = resposta.json()
    if not isinstance(corpo, dict):
        return {"features": []}
    return corpo


def _esperar_nominatim() -> None:
    global _ultimo_nominatim
    with _trava_nominatim:
        agora = time.monotonic()
        espera = 1.0 - (agora - _ultimo_nominatim)
        if _ultimo_nominatim and espera > 0:
            time.sleep(espera)
        _ultimo_nominatim = time.monotonic()


def consultar_nominatim(q: str) -> list[dict[str, Any]]:
    _esperar_nominatim()
    with _cliente() as cliente:
        resposta = cliente.get(
            URL_NOMINATIM,
            params={"q": q, "countrycodes": "br", "format": "jsonv2", "limit": 8, "addressdetails": 1},
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )
        resposta.raise_for_status()
        corpo = resposta.json()
    return corpo if isinstance(corpo, list) else []


def _lugar_photon(feature: dict[str, Any]) -> dict[str, Any] | None:
    props = feature.get("properties") or {}
    codigo = str(props.get("countrycode") or "").upper()
    pais = str(props.get("country") or "")
    if codigo != "BR" and pais.lower() not in {"brazil", "brasil"}:
        return None
    coords = (feature.get("geometry") or {}).get("coordinates") or []
    if len(coords) < 2:
        return None
    return _montar(str(props.get("name") or props.get("street") or props.get("city") or "Lugar"), [props.get("street"), props.get("district"), props.get("city"), props.get("state")], float(coords[0]), float(coords[1]))


def _lugar_nominatim(item: dict[str, Any]) -> dict[str, Any] | None:
    endereco = item.get("address") or {}
    codigo = str(endereco.get("country_code") or "").upper()
    if codigo and codigo != "BR":
        return None
    try:
        lat = float(item["lat"])
        lon = float(item["lon"])
    except (KeyError, TypeError, ValueError):
        return None
    nome = str(item.get("name") or endereco.get("road") or endereco.get("suburb") or item.get("display_name") or "Lugar")
    return _montar(nome, [endereco.get("road"), endereco.get("suburb"), endereco.get("city") or endereco.get("town"), endereco.get("state")], lon, lat)


def _montar(nome: str, partes: list[Any], lon: float, lat: float) -> dict[str, Any] | None:
    if not (-75 <= lon <= -30 and -35 <= lat <= 6):
        return None
    detalhe = ", ".join(str(p) for p in partes if p and str(p) != nome)
    return {"nome": nome, "detalhe": detalhe, "lat": lat, "lon": lon}


def geocodificar(
    q: str,
    consultar: Callable[[str], dict[str, Any]] | None = None,
    reserva: Callable[[str], list[dict[str, Any]]] | None = None,
) -> list[dict[str, Any]]:
    chave = " ".join(q.strip().lower().split())
    if len(chave) < 3:
        raise ValueError("curta")
    agora = time.monotonic()
    global _chamadas
    janela = _limite()
    _chamadas = [t for t in _chamadas if agora - t < 60]
    guardado = _cache.get(chave)
    if guardado and agora - guardado[0] < TTL:
        return guardado[1]
    if len(_chamadas) >= janela:
        raise ValueError("limite")
    _chamadas.append(agora)
    termo = q.strip()
    lugares: list[dict[str, Any]] = []
    try:
        corpo = (consultar or consultar_photon)(termo)
        for feature in corpo.get("features") or []:
            if isinstance(feature, dict):
                lugar = _lugar_photon(feature)
                if lugar:
                    lugares.append(lugar)
    except Exception as exc:
        logger.warning("Photon indisponível (%s)", type(exc).__name__)
        if consultar is not None and reserva is None:
            raise
        try:
            bruto = (reserva or consultar_nominatim)(termo)
        except Exception:
            logger.warning("Nominatim indisponível")
            raise
        for item in bruto:
            if isinstance(item, dict):
                lugar = _lugar_nominatim(item)
                if lugar:
                    lugares.append(lugar)
        logger.info("Nominatim retornou %s resultados", len(lugares))
    if len(_cache) > 200:
        _cache.pop(next(iter(_cache)))
    _cache[chave] = (agora, lugares)
    return lugares
