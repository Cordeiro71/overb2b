"""Séries anuais a partir de 2022. Anos parciais não se comparam com ano cheio sem aviso."""

from __future__ import annotations

from typing import Any

from .store import Store


def _texto(valor: Any) -> str | None:
    return None if valor is None or valor != valor or str(valor).strip() in ("", "—") else str(valor)


def indicadores(store: Store, nivel: str) -> list[dict[str, Any]]:
    """As séries que existem, com nome, unidade e tema do catálogo (sem isso a tela só teria o código)."""
    tabela = "serie_municipio" if nivel == "municipio" else "serie_uf"
    catalogo = store._arquivo("indicador_catalogo.parquet")
    with store._lock:
        linhas = store.con.execute(
            f"""
            SELECT s.indicador_id, s.ano_min, s.ano_max, s.tem_parcial, c.nome, c.unidade, c.tema, c.descricao, c.fonte
            FROM (
                SELECT indicador_id, MIN(ano) AS ano_min, MAX(ano) AS ano_max, BOOL_OR(periodo_parcial) AS tem_parcial
                FROM {tabela}
                GROUP BY 1
            ) s
            LEFT JOIN (SELECT * FROM read_parquet('{catalogo}') WHERE tabela = '{tabela}') c ON c.indicador = s.indicador_id
            ORDER BY 1
            """
        ).fetchall()
    return [
        {
            "indicador": str(ident),
            "rotulo": _texto(nome) or str(ident).replace("_", " ").capitalize(),
            "unidade": _texto(unidade),
            "tema": _texto(tema),
            "descricao": _texto(descricao),
            "fonte": _texto(fonte),
            "ano_min": int(ano_min),
            "ano_max": int(ano_max),
            "tem_parcial": bool(tem_parcial),
        }
        for ident, ano_min, ano_max, tem_parcial, nome, unidade, tema, descricao, fonte in linhas
    ]


def _linhas(quadro) -> list[dict[str, Any]]:
    saida = []
    for linha in quadro.itertuples(index=False):
        saida.append(
            {
                "ano": int(linha.ano),
                "valor": None if linha.valor != linha.valor else float(linha.valor),
                "data_ref": None if linha.data_ref is None else str(linha.data_ref),
                "periodo_parcial": bool(linha.periodo_parcial),
                "fonte": None if linha.fonte is None else str(linha.fonte),
            }
        )
    return saida


def serie_lugar(store: Store, codigo: str, indicador: str) -> dict[str, Any]:
    with store._lock:
        mun = store.con.execute(
            """
            SELECT ano, valor, data_ref, periodo_parcial, fonte
            FROM serie_municipio
            WHERE cod_municipio_ibge = ? AND indicador_id = ?
            ORDER BY ano
            """,
            [codigo, indicador],
        ).fetchdf()
        uf = store.con.execute(
            """
            SELECT s.ano, s.valor, s.data_ref, s.periodo_parcial, s.fonte, s.metodo, s.sigla_uf
            FROM serie_uf s
            JOIN perfil_municipio m ON m.sigla_uf = s.sigla_uf
            WHERE m.cod_municipio_ibge = ? AND s.indicador_id = ?
            ORDER BY s.ano
            """,
            [codigo, indicador],
        ).fetchdf()
        metodo = None if uf.empty else _texto(uf.iloc[0].metodo)
        # Somar médias estaduais altera a evolução quando os pesos mudam entre anos.
        if metodo and "ponderada" in metodo:
            peso = {
                "média dos municípios ponderada por participantes do ENEM": "enem_participantes",
                "média dos municípios ponderada por pessoal assalariado (CEMPRE)": "cempre_pessoal_assalariado",
            }.get(metodo)
            if peso:
                fonte_peso = """SELECT cod_municipio_ibge, ano, valor AS peso
                                FROM serie_municipio WHERE indicador_id = ?"""
                chaves = "cod_municipio_ibge, ano"
            elif "Censo 2022" in metodo:
                fonte_peso = "SELECT cod_municipio_ibge, pop_censo2022 AS peso FROM perfil_municipio"
                chaves = "cod_municipio_ibge"
            else:
                fonte_peso = "SELECT NULL AS cod_municipio_ibge, NULL AS peso WHERE false"
                chaves = "cod_municipio_ibge"
            brasil = store.con.execute(
                f"""
                SELECT ano, weighted_avg(s.valor, p.peso) AS valor,
                       BOOL_OR(s.periodo_parcial) AS periodo_parcial,
                       MIN(s.fonte) AS fonte, MIN(s.data_ref) AS data_ref
                FROM serie_municipio s
                JOIN ({fonte_peso}) p USING ({chaves})
                WHERE s.indicador_id = ? AND p.peso > 0 AND s.valor IS NOT NULL
                GROUP BY ano ORDER BY ano
                """,
                [peso, indicador] if peso else [indicador],
            ).fetchdf()
        else:
            brasil = store.con.execute(
                """
                SELECT ano, SUM(valor) AS valor, BOOL_OR(periodo_parcial) AS periodo_parcial,
                       MIN(fonte) AS fonte, MIN(data_ref) AS data_ref
                FROM serie_uf
                WHERE indicador_id = ? AND metodo = 'soma dos municípios'
                GROUP BY ano ORDER BY ano
                """,
                [indicador],
            ).fetchdf()
    return {
        "indicador": indicador,
        "municipio": _linhas(mun),
        "uf": _linhas(uf),
        "brasil": _linhas(brasil),
        "aproximacao_uf": True,
        "metodo_uf": metodo,
        "aviso": "A série da UF e a do Brasil nesta visão são aproximações agregadas dos municípios, salvo quando a fonte é oficial por UF.",
    }


def mapa_ano(store: Store, nivel: str, indicador: str, ano: int) -> dict[str, Any]:
    tabela = "serie_municipio" if nivel == "municipio" else "serie_uf"
    id_col = "cod_municipio_ibge" if nivel == "municipio" else "sigla_uf"
    with store._lock:
        quadro = store.con.execute(
            f"""
            SELECT {id_col} AS id, valor, periodo_parcial, data_ref, fonte
            FROM {tabela}
            WHERE indicador_id = ? AND ano = ?
            """,
            [indicador, ano],
        ).fetchdf()
    parcial = bool(quadro["periodo_parcial"].fillna(False).any()) if not quadro.empty else False
    return {
        "ano": ano,
        "periodo_parcial": parcial,
        "data_ref": None if quadro.empty else str(quadro.iloc[0].data_ref),
        "fonte": None if quadro.empty else str(quadro.iloc[0].fonte),
        "ids": [str(v) for v in quadro["id"].tolist()],
        "valores": [None if v != v else float(v) for v in quadro["valor"].tolist()],
    }


def crescimento(store: Store, nivel: str, indicador: str, ano_a: int, ano_b: int, uf: str | None, limite: int) -> dict[str, Any]:
    tabela = "serie_municipio" if nivel == "municipio" else "serie_uf"
    id_col = "cod_municipio_ibge" if nivel == "municipio" else "sigla_uf"
    filtro_uf = ""
    params: list[Any] = [indicador, ano_a, indicador, ano_b]
    if nivel == "municipio" and uf:
        filtro_uf = " AND a_id IN (SELECT cod_municipio_ibge FROM perfil_municipio WHERE sigla_uf = ?)"
    with store._lock:
        flags = store.con.execute(
            f"""
            SELECT ano, BOOL_OR(periodo_parcial) AS parcial, MIN(data_ref) AS data_ref
            FROM {tabela}
            WHERE indicador_id = ? AND ano IN (?, ?)
            GROUP BY ano
            """,
            [indicador, ano_a, ano_b],
        ).fetchdf()
        extra = [uf] if filtro_uf else []
        quadro = store.con.execute(
            f"""
            WITH a AS (
              SELECT {id_col} AS id, valor, periodo_parcial FROM {tabela}
              WHERE indicador_id = ? AND ano = ?
            ), b AS (
              SELECT {id_col} AS id, valor, periodo_parcial FROM {tabela}
              WHERE indicador_id = ? AND ano = ?
            )
            SELECT a.id, a.valor AS valor_a, b.valor AS valor_b,
                   b.valor - a.valor AS variacao_abs,
                   CASE WHEN a.valor IS NULL OR a.valor = 0 THEN NULL
                        ELSE (b.valor - a.valor) / abs(a.valor) * 100 END AS variacao_pct,
                   a.periodo_parcial OR b.periodo_parcial AS parcial
            FROM a JOIN b USING (id)
            WHERE a.valor IS NOT NULL AND b.valor IS NOT NULL
            {filtro_uf.replace("a_id", "a.id")}
            ORDER BY variacao_pct DESC NULLS LAST
            LIMIT {int(limite)}
            """,
            [*params, *extra],
        ).fetchdf()
    parciais = [
        {"ano": int(linha.ano), "data_ref": None if linha.data_ref is None else str(linha.data_ref)}
        for linha in flags.itertuples(index=False)
        if bool(linha.parcial)
    ]
    return {
        "indicador": indicador,
        "ano_a": ano_a,
        "ano_b": ano_b,
        "aproximacao_uf": nivel == "uf",
        "aviso_parcial": "Um dos anos é parcial e não deve ser comparado com um ano cheio." if parciais else None,
        "anos_parciais": parciais,
        "linhas": [
            {
                "id": str(linha.id),
                "valor_a": float(linha.valor_a),
                "valor_b": float(linha.valor_b),
                "variacao_abs": float(linha.variacao_abs),
                "variacao_pct": None if linha.variacao_pct != linha.variacao_pct else float(linha.variacao_pct),
                "parcial": bool(linha.parcial),
            }
            for linha in quadro.itertuples(index=False)
        ],
    }
