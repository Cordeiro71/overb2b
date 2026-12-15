"""Ajuste da unidade heurística do catálogo (fração 0–1 × percentual)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class AjusteUnidade:
    unidade_exibicao: str
    fator: float
    nota: str | None
    unidade_catalogo: str


def _num(v: float | None) -> float | None:
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if f != f:  # NaN
        return None
    return f


def classificar_unidade(
    indicador: str,
    unidade: str | None,
    *,
    valor_min: float | None = None,
    valor_max: float | None = None,
    p50: float | None = None,
    p95: float | None = None,
) -> AjusteUnidade:
    """Decide a unidade mostrada na interface.

    O campo `unidade` do catálogo é inferido por heurística. Os casos que
    importam:

    - `fração (0–1)` com máximo perto de 1: o arquivo guarda proporção.
      A tela mostra percentual (valor × 100).
    - `%` cuja mediana e o p95 cabem em ~0–1, mesmo com um outlier acima de 1:
      também é fração (ex.: alfabetização, crescimento, share do Bolsa Família).
    - `%` com mediana já na casa das dezenas: percentual de verdade, fator 1.
    - `densidade_hab_km2` marcado como `km²`: é habitante por km².
    """

    catalogo = (unidade or "").strip()
    baixo = catalogo.lower()
    vmin = _num(valor_min)
    vmax = _num(valor_max)
    med = _num(p50)
    p95v = _num(p95)
    nome = indicador.lower()

    if nome == "densidade_hab_km2" or (
        nome.startswith("densidade_hab") and baixo in {"km²", "km2", ""}
    ):
        return AjusteUnidade(
            unidade_exibicao="hab/km²",
            fator=1.0,
            nota=(
                "O catálogo marca a unidade como km² por heurística. "
                "O indicador é densidade demográfica (hab/km²)."
            ),
            unidade_catalogo=catalogo or "km²",
        )

    if "fração" in baixo or "fracao" in baixo:
        teto = p95v if p95v is not None else vmax
        if teto is None or teto <= 2.5:
            return AjusteUnidade(
                unidade_exibicao="%",
                fator=100.0,
                nota=(
                    "O arquivo guarda fração entre 0 e 1. "
                    "A interface mostra o percentual (valor × 100)."
                ),
                unidade_catalogo=catalogo,
            )
        return AjusteUnidade(
            unidade_exibicao="%",
            fator=1.0,
            nota=(
                "A unidade heurística diz fração, mas a faixa passa de 2,5. "
                "Mostramos o número na escala do arquivo."
            ),
            unidade_catalogo=catalogo,
        )

    if catalogo == "%":
        parece_fracao = False
        if med is not None and p95v is not None:
            parece_fracao = med <= 1.2 and p95v <= 2.5
        elif vmax is not None and vmin is not None:
            parece_fracao = vmin >= -1.5 and vmax <= 1.5
        if parece_fracao:
            return AjusteUnidade(
                unidade_exibicao="%",
                fator=100.0,
                nota=(
                    "O catálogo diz '%', mas a maior parte dos valores está "
                    "entre 0 e 1 (fração). Exibimos como percentual (valor × 100)."
                ),
                unidade_catalogo=catalogo,
            )
        return AjusteUnidade(
            unidade_exibicao="%",
            fator=1.0,
            nota=None,
            unidade_catalogo=catalogo,
        )

    if catalogo == "contagem":
        return AjusteUnidade("", 1.0, None, catalogo)

    return AjusteUnidade(catalogo or "—", 1.0, None, catalogo or "—")


_SEM_PER_CAPITA = {
    "%",
    "hab/km²",
    "índice (adimensional)",
    "por mil hab.",
    "por 100 mil hab.",
    "por 100 hab.",
    "por 100 domicílios",
    "por km²",
    "R$ por habitante",
    "anos",
    "°C",
    "razão",
    "graus decimais",
    "código",
    "texto",
    "texto/código",
    "data",
    "horas",
    "vezes/ano",
    "L/hab./dia",
    "kWh/mês por UC",
    "indicador 0/1",
    "salários mínimos",
    "dias",
    "mm",
    "WKB, SIRGAS 2000 (EPSG:4674)",
}

_COM_POR_KM2 = {"contagem", "R$", "R$ mil", "US$", "ha", "t", "kW", "m²", "km"}


def normalizacoes_validas(indicador: str, unidade_catalogo: str, unidade_exibicao: str) -> list[str]:
    """Total sempre. Por km² e per capita só quando a conta não é uma taxa."""

    nome = indicador.lower()
    opcoes = ["total"]
    ja_densidade = (
        nome.endswith("_por_km2")
        or nome.startswith("densidade_")
        or unidade_catalogo == "por km²"
        or unidade_exibicao == "hab/km²"
    )
    ja_per_capita = any(
        p in nome
        for p in (
            "per_capita",
            "por_mil",
            "por_hab",
            "por_100",
            "_per_capita",
        )
    ) or unidade_catalogo in {
        "por mil hab.",
        "por 100 mil hab.",
        "por 100 hab.",
        "por 100 domicílios",
        "R$ por habitante",
        "L/hab./dia",
        "kWh/mês por UC",
    }
    taxa = (
        unidade_exibicao == "%"
        or unidade_catalogo in _SEM_PER_CAPITA
        or nome.startswith(("share_", "pct_", "taxa_", "indice_", "sc_", "score_"))
        or "_pct" in nome
        or "_share_" in nome
        or "preco_" in nome
        or nome.startswith("preco")
        or "idade_media" in nome
    )
    if not ja_densidade and not taxa and unidade_catalogo in _COM_POR_KM2 and nome != "area_km2":
        opcoes.append("por_km2")
    if not ja_per_capita and not taxa and unidade_catalogo in _COM_POR_KM2 | {"km²", "km"} and nome != "area_km2":
        opcoes.append("per_capita")
    return opcoes
