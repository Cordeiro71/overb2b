"""Totais de uma área desenhada, somando as células H3 que caem dentro."""

from __future__ import annotations

import math
from typing import Any

import h3
import pandas as pd

from .store import ESTRUTURAIS, NIVEIS, Store, _aspas, _num

LIMITE_CELULAS = 20000
LIMITE_VERTICES = 400

DESTAQUES = (
    "pop_est",
    "pop_censo2022",
    "pop_estimada_2025",
    "domicilios_part_ocupados",
    "renda_media_responsavel",
    "renda_media_resp_est",
    "estab_ativos",
    "empresas_ativas",
    "massa_renda_mensal_rs",
    "massa_renda_mensal_est",
    "indice_poder_consumo",
)

_NAO_SOMA = (
    "media",
    "taxa",
    "share",
    "pct",
    "indice",
    "densidade",
    "cresc",
    "cobertura",
    "per_capita",
    "razao",
)


def anel_circulo(lon: float, lat: float, raio_m: float, passos: int = 64) -> list[list[float]]:
    anel: list[list[float]] = []
    cos = max(0.2, math.cos(math.radians(lat)))
    for i in range(passos):
        ang = 2 * math.pi * i / passos
        dlat = (raio_m * math.cos(ang)) / 111_320
        dlon = (raio_m * math.sin(ang)) / (111_320 * cos)
        anel.append([lon + dlon, lat + dlat])
    anel.append(anel[0])
    return anel


def _fechado(anel: list[list[float]]) -> list[tuple[float, float]]:
    if len(anel) < 3 or len(anel) > LIMITE_VERTICES:
        raise ValueError("geometria")
    pontos: list[tuple[float, float]] = []
    for par in anel:
        if not isinstance(par, (list, tuple)) or len(par) < 2:
            raise ValueError("geometria")
        lon, lat = float(par[0]), float(par[1])
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ValueError("geometria")
        pontos.append((lat, lon))
    if pontos[0] != pontos[-1]:
        pontos.append(pontos[0])
    if len(pontos) < 4:
        raise ValueError("geometria")
    return pontos


def celulas_do_anel(anel: list[list[float]], resolucao: int) -> list[str]:
    pontos = _fechado(anel)
    try:
        achadas = h3.polygon_to_cells(h3.LatLngPoly(pontos), resolucao)
    except Exception as exc:
        raise ValueError("geometria") from exc
    return sorted(achadas)


def _soma(meta_agregacao: str | None, indicador: str, unidade: str) -> bool:
    ag = (meta_agregacao or "").lower()
    if ag.startswith("soma"):
        return True
    if ag.startswith("média") or ag.startswith("media") or "ponderad" in ag or ag.startswith("recalculado"):
        return False
    nome = indicador.lower()
    if any(trecho in nome for trecho in _NAO_SOMA):
        return False
    un = (unidade or "").lower()
    if un in {"%", "fração (0–1)", "fração (0-1)", "índice (adimensional)", "indice (adimensional)"}:
        return False
    if un in {"contagem", "r$", "km²", "km2"}:
        return True
    return nome.startswith("pop") or "domicilio" in nome or "estab" in nome or "empresa" in nome or "massa" in nome or nome.startswith("pib") or "abertura" in nome


def agregar_celulas(store: Store, nivel: str, celulas: list[str]) -> dict[str, Any]:
    if nivel not in ("h3r7", "h3r8"):
        raise ValueError("nivel")
    if len(celulas) > LIMITE_CELULAS:
        raise ValueError("area_grande")
    spec = NIVEIS[nivel]
    tabela = spec["tabela"]
    peso_nome = spec["pop"]
    if not celulas:
        return {"nivel": nivel, "celulas": 0, "celulas_com_dado": 0, "totais": []}
    with store._lock:
        quadro = store.con.execute(
            f"SELECT * FROM {tabela} WHERE {_aspas(spec['id'])} IN (SELECT unnest(?))",
            [celulas],
        ).fetchdf()
    metas = [m for m in store.catalogo if m.tabela == tabela and m.numerico and m.indicador not in ESTRUTURAIS and m.publico()["mapa"]]
    if quadro.empty:
        return {"nivel": nivel, "celulas": len(celulas), "celulas_com_dado": 0, "totais": []}
    pesos = pd.to_numeric(quadro[peso_nome], errors="coerce") if peso_nome in quadro.columns else None
    linhas = []
    for meta in metas:
        if meta.indicador not in quadro.columns:
            continue
        serie = pd.to_numeric(quadro[meta.indicador], errors="coerce") * float(meta.ajuste.fator)
        if not serie.notna().any():
            continue
        soma = _soma(meta.agregacao_uf, meta.indicador, meta.ajuste.unidade_catalogo)
        nota = None
        agregacao = "soma"
        if soma:
            valor = _num(serie.sum(min_count=1))
        elif pesos is not None:
            validos = serie.notna() & pesos.notna() & (pesos > 0)
            if validos.any():
                valor = float((serie[validos] * pesos[validos]).sum() / pesos[validos].sum())
            else:
                valor = _num(serie.mean())
            agregacao = "media_ponderada_pop"
            nota = "Média ponderada pela população da célula."
        else:
            valor = _num(serie.mean())
            agregacao = "media_simples"
            nota = "Média simples: esta grade não tem população para ponderar."
        pub = meta.publico()
        linhas.append(
            {
                "indicador": meta.indicador,
                "rotulo": pub["rotulo"],
                "rotulo_curto": pub["rotulo_curto"],
                "periodo": pub["periodo"],
                "revisar": pub["revisar"],
                "valor": valor,
                "unidade": pub["unidade"],
                "ano_ref": pub["ano_ref"],
                "fonte": pub["fonte"],
                "selo": pub["selo"],
                "agregacao": agregacao,
                "nota": nota,
            }
        )
    ordem = {nome: i for i, nome in enumerate(DESTAQUES)}
    linhas.sort(key=lambda item: (ordem.get(item["indicador"], 1000), item["agregacao"] != "soma", item["rotulo"]))
    return {
        "nivel": nivel,
        "celulas": len(celulas),
        "celulas_com_dado": int(len(quadro)),
        "totais": linhas,
    }
