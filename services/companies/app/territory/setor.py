"""Contagem de estabelecimentos por setor CNAE na grade H3."""

from __future__ import annotations

from typing import Any

from .store import Store


def opcoes(store: Store, grade: str) -> list[dict[str, Any]]:
    tabela = "setor_h3r8" if grade == "h3r8" else "setor_h3r7"
    with store._lock:
        quadro = store.con.execute(
            f"""
            SELECT nivel, codigo, MIN(descricao) AS descricao
            FROM {tabela}
            GROUP BY 1, 2
            ORDER BY 1, 2
            """
        ).fetchdf()
    return [
        {"nivel": str(linha.nivel), "codigo": str(linha.codigo), "descricao": None if linha.descricao is None else str(linha.descricao)}
        for linha in quadro.itertuples(index=False)
    ]


def grade(
    store: Store,
    *,
    resolucao: str,
    nivel: str,
    codigo: str,
    celulas: list[str] | None,
    min_lon: float | None,
    min_lat: float | None,
    max_lon: float | None,
    max_lat: float | None,
    ano: int | None,
) -> dict[str, Any]:
    tabela = "setor_h3r8" if resolucao == "h3r8" else "setor_h3r7"
    perfil = "perfil_grade_h3r8" if resolucao == "h3r8" else "perfil_grade_h3r7"
    where = ["s.nivel = ?", "s.codigo = ?"]
    params: list[Any] = [nivel, codigo]
    if celulas:
        where.append("s.cell_id IN (SELECT unnest(?))")
        params.append(celulas)
    elif None not in (min_lon, min_lat, max_lon, max_lat):
        where.append(
            f"s.cell_id IN (SELECT cell_id FROM {perfil} WHERE lon BETWEEN ? AND ? AND lat BETWEEN ? AND ?)"
        )
        params.extend([min_lon, max_lon, min_lat, max_lat])
    abertura = f"s.aberturas_{ano}" if ano else "NULL"
    baixa = f"s.baixas_{ano}" if ano else "NULL"
    if ano and ano not in range(2022, 2027):
        raise ValueError("ano")
    with store._lock:
        quadro = store.con.execute(
            f"""
            SELECT s.cell_id AS id,
                   s.n_ativos AS valor,
                   s.n_ativos / NULLIF(p.area_km2, 0) AS densidade,
                   {abertura} AS aberturas,
                   {baixa} AS baixas,
                   s.descricao,
                   s.data_ref
            FROM {tabela} s
            LEFT JOIN {perfil} p ON p.cell_id = s.cell_id
            WHERE {' AND '.join(where)}
            """,
            params,
        ).fetchdf()
    return {
        "resolucao": resolucao,
        "nivel": nivel,
        "codigo": codigo,
        "ano": ano,
        "data_ref": None if quadro.empty else str(quadro.iloc[0].data_ref),
        "ids": [str(v) for v in quadro["id"].tolist()],
        "valores": [float(v) for v in quadro["valor"].tolist()],
        "densidade": [None if v != v else float(v) for v in quadro["densidade"].tolist()],
        "aberturas": [None if v != v else float(v) for v in quadro["aberturas"].tolist()] if ano else [],
        "baixas": [None if v != v else float(v) for v in quadro["baixas"].tolist()] if ano else [],
        "total_ativos": float(quadro["valor"].sum()) if not quadro.empty else 0,
    }
