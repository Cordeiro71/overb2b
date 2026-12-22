"""Lista paginada de estabelecimentos ativos. O parquet fica no disco; o filtro usa o H3."""

from __future__ import annotations

import csv
import io
import unicodedata
from datetime import date
from typing import Any

from .store import Store

LIMITE_PAGINA = 100
LIMITE_CSV = 50_000
LIMITE_PONTOS = 5_000
METODOS = {"endereco_cnefe", "cep8_centroide", "sede_municipio"}
PORTES = {
    "MEI",
    "Microempresa ou não informado",
    "Empresa de pequeno porte",
    "Demais",
}

NOME_SQL = """
CASE
  WHEN nome_fantasia IS NOT NULL AND nome_fantasia <> '' THEN nome_fantasia
  WHEN flag_mei_ei THEN 'MEI · ' || COALESCE(desc_cnae_principal, 'atividade não informada')
  ELSE COALESCE(razao_social, desc_cnae_principal, 'Estabelecimento')
END
"""

COLUNAS = f"""
  cnpj,
  {NOME_SQL} AS nome_exibicao,
  nome_fantasia,
  CASE WHEN flag_mei_ei THEN NULL ELSE razao_social END AS razao_social,
  cod_cnae_principal,
  desc_cnae_principal,
  secao_cnae,
  divisao_cnae,
  porte,
  flag_mei_ei,
  CAST(data_inicio_atividade AS VARCHAR) AS data_inicio_atividade,
  cod_municipio_ibge,
  sigla_uf,
  bairro,
  cep,
  CASE WHEN flag_mei_ei THEN NULL ELSE logradouro END AS logradouro,
  CASE WHEN flag_mei_ei THEN NULL ELSE numero END AS numero,
  lat,
  lon,
  metodo_geo,
  erro_estimado_m,
  h3_r7,
  h3_r8,
  data_ref
"""


def _where(filtros: dict[str, Any]) -> tuple[str, list[Any]]:
    partes = ["TRUE"]
    params: list[Any] = []
    if filtros.get("h3_r8"):
        partes.append("h3_r8 IN (SELECT unnest(?))")
        params.append(list(filtros["h3_r8"]))
    if filtros.get("h3_r7"):
        partes.append("h3_r7 IN (SELECT unnest(?))")
        params.append(list(filtros["h3_r7"]))
    if filtros.get("municipio"):
        partes.append("cod_municipio_ibge = ?")
        params.append(filtros["municipio"])
    if filtros.get("secao"):
        partes.append("secao_cnae = ?")
        params.append(filtros["secao"])
    if filtros.get("divisao"):
        partes.append("divisao_cnae = ?")
        params.append(filtros["divisao"])
    if filtros.get("cnae"):
        partes.append("cod_cnae_principal = ?")
        params.append(filtros["cnae"])
    if filtros.get("porte"):
        partes.append("porte = ?")
        params.append(filtros["porte"])
    if filtros.get("mei") is True:
        partes.append("flag_mei_ei")
    elif filtros.get("mei") is False:
        partes.append("NOT flag_mei_ei")
    if filtros.get("abertura_de"):
        partes.append("data_inicio_atividade >= CAST(? AS DATE)")
        params.append(filtros["abertura_de"])
    if filtros.get("abertura_ate"):
        partes.append("data_inicio_atividade <= CAST(? AS DATE)")
        params.append(filtros["abertura_ate"])
    if filtros.get("cnpjs"):
        partes.append("cnpj IN (SELECT unnest(?))")
        params.append(filtros["cnpjs"])
    if filtros.get("q"):
        # busca por nome sem acento nem caixa; a razão social do MEI é o nome da pessoa e fica fora
        partes.append(
            "(strip_accents(lower(COALESCE(nome_fantasia, ''))) LIKE ? ESCAPE '\\'"
            " OR (NOT flag_mei_ei AND strip_accents(lower(COALESCE(razao_social, ''))) LIKE ? ESCAPE '\\'))"
        )
        termo = "%" + _sem_acento(filtros["q"]).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        params.extend([termo, termo])
    if filtros.get("metodo_geo"):
        partes.append("metodo_geo = ?")
        params.append(filtros["metodo_geo"])
    elif not filtros.get("incluir_sede"):
        partes.append("metodo_geo IS DISTINCT FROM 'sede_municipio'")
    if filtros.get("retangulo"):
        min_lon, min_lat, max_lon, max_lat = filtros["retangulo"]
        partes.append("lon BETWEEN ? AND ? AND lat BETWEEN ? AND ?")
        params.extend([min_lon, max_lon, min_lat, max_lat])
    if filtros.get("somente_pontos"):
        partes.append("metodo_geo IN ('endereco_cnefe', 'cep8_centroide')")
        partes.append("lat IS NOT NULL AND lon IS NOT NULL")
    return " AND ".join(partes), params


def _sem_acento(texto: str) -> str:
    base = unicodedata.normalize("NFD", texto or "")
    return "".join(c for c in base if unicodedata.category(c) != "Mn").lower().strip()


def _referencia(store: Store) -> str | None:
    """Competência do cadastro ("2026-11"). Lida uma vez: o arquivo não muda com o serviço no ar."""
    chave = ("empresas", "data_ref")
    if chave not in store._cache:
        with store._lock:
            ref = store.con.execute("SELECT MAX(data_ref) FROM estabelecimentos").fetchone()[0]
        store._cache[chave] = None if ref is None else str(ref)
    return store._cache[chave]


def _corte_12m(store: Store) -> str:
    """Primeiro dia do período de 12 meses que termina na competência do cadastro."""
    ref = _referencia(store) or ""
    try:
        ano, mes = int(ref[:4]), int(ref[5:7])
    except ValueError:
        hoje = date.today()
        ano, mes = hoje.year, hoje.month
    mes += 1
    if mes > 12:
        ano, mes = ano + 1, 1
    return f"{ano - 1:04d}-{mes:02d}-01"


def _descricoes_setor(store: Store) -> dict[tuple[str, str], str]:
    chave = ("empresas", "descricoes_setor")
    if chave not in store._cache:
        with store._lock:
            linhas = store.con.execute("SELECT nivel, codigo, MIN(descricao) FROM setor_h3r7 GROUP BY 1, 2").fetchall()
        store._cache[chave] = {(str(n), str(c)): str(d) for n, c, d in linhas if d}
    return store._cache[chave]


def resumo(store: Store, filtros: dict[str, Any]) -> dict[str, Any]:
    """Quantas empresas o filtro pega e como elas se dividem no nível seguinte: setor, depois divisão, depois atividade."""
    where, params = _where(filtros)
    corte = _corte_12m(store)
    if filtros.get("cnae"):
        nivel = coluna = None
    elif filtros.get("divisao"):
        nivel, coluna = "cnae", "cod_cnae_principal"
    elif filtros.get("secao"):
        nivel, coluna = "divisao", "divisao_cnae"
    else:
        nivel, coluna = "secao", "secao_cnae"
    contagens = "COUNT(*), COUNT(*) FILTER (WHERE data_inicio_atividade >= CAST(? AS DATE)), COUNT(*) FILTER (WHERE flag_mei_ei)"
    with store._lock:
        total, novas, mei = store.con.execute(f"SELECT {contagens} FROM estabelecimentos WHERE {where}", [corte, *params]).fetchone()
        linhas = []
        if coluna:
            linhas = store.con.execute(
                f"""
                SELECT {coluna}, MIN(desc_cnae_principal), {contagens}
                FROM estabelecimentos
                WHERE {where} AND {coluna} IS NOT NULL
                GROUP BY 1
                ORDER BY 3 DESC
                """,
                [corte, *params],
            ).fetchall()
    descricoes = _descricoes_setor(store) if nivel in ("secao", "divisao") else {}
    return {
        "total": int(total),
        "abertas_12m": int(novas),
        "mei": int(mei),
        "desde": corte,
        "data_ref": _referencia(store),
        "nivel_grupos": nivel,
        "grupos": [
            {
                "nivel": nivel,
                "codigo": str(codigo),
                "descricao": (desc_cnae if nivel == "cnae" else descricoes.get((nivel, str(codigo)))) or str(codigo),
                "total": int(n),
                "abertas_12m": int(n12),
                "mei": int(nmei),
            }
            for codigo, desc_cnae, n, n12, nmei in linhas
        ],
    }


def _registros(cursor) -> list[dict[str, Any]]:
    """Linhas como dicionários, com NULL do banco virando None.

    Não passa por DataFrame: nele o NULL numérico vira NaN, que não é JSON válido e derrubava a resposta
    (erro 500 na lista de empresas de qualquer município com coordenada ou erro estimado ausente)."""
    colunas = [d[0] for d in cursor.description]
    return [dict(zip(colunas, linha)) for linha in cursor.fetchall()]


ORDENS = {"nome": "nome_exibicao", "recentes": "data_inicio_atividade DESC NULLS LAST, nome_exibicao"}


def listar(store: Store, filtros: dict[str, Any], *, pagina: int, limite: int, ordem: str = "nome") -> dict[str, Any]:
    where, params = _where(filtros)
    limite = max(1, min(limite, LIMITE_PAGINA))
    pagina = max(1, pagina)
    offset = (pagina - 1) * limite
    with store._lock:
        total = store.con.execute(
            f"SELECT COUNT(*) FROM estabelecimentos WHERE {where}",
            params,
        ).fetchone()[0]
        itens = _registros(store.con.execute(
            f"SELECT {COLUNAS} FROM estabelecimentos WHERE {where} ORDER BY {ORDENS[ordem]}, cnpj LIMIT ? OFFSET ?",
            [*params, limite, offset],
        ))
    return {
        "pagina": pagina,
        "limite": limite,
        "total": int(total),
        "data_ref": _referencia(store),
        "itens": itens,
    }


def csv_cell(value):
    if value is None:
        return ""
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    if isinstance(value, float):
        return str(value).replace(".", ",")
    return value


def exportar_csv(store: Store, filtros: dict[str, Any], ordem: str = "nome") -> str:
    where, params = _where(filtros)
    with store._lock:
        cursor = store.con.execute(
            f"SELECT {COLUNAS} FROM estabelecimentos WHERE {where} ORDER BY {ORDENS[ordem]}, cnpj LIMIT {LIMITE_CSV}",
            params,
        )
        colunas = [d[0] for d in cursor.description]
        linhas = cursor.fetchall()
    # O Excel em português abre assim em colunas e com acentos: marca de UTF-8 e ponto e vírgula.
    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf, delimiter=";")
    writer.writerow(colunas)
    for linha in linhas:
        writer.writerow([csv_cell(v) for v in linha])
    return buf.getvalue()


def pontos(store: Store, filtros: dict[str, Any], limite: int = LIMITE_PONTOS) -> dict[str, Any]:
    """Empresas com endereço localizado, para desenhar no mapa. Vêm primeiro as de endereço exato e, entre elas, as mais novas.

    `total` é quantas o filtro pega; quando passa do limite, a tela avisa para aproximar ou escolher um setor."""
    filtros = {**filtros, "somente_pontos": True, "incluir_sede": False}
    where, params = _where(filtros)
    limite = max(1, min(limite, LIMITE_PONTOS))
    with store._lock:
        total = store.con.execute(f"SELECT COUNT(*) FROM estabelecimentos WHERE {where}", params).fetchone()[0]
        itens = _registros(store.con.execute(
            f"""
            SELECT cnpj, {NOME_SQL} AS nome_exibicao, desc_cnae_principal, secao_cnae, porte, flag_mei_ei,
                   CAST(data_inicio_atividade AS VARCHAR) AS data_inicio_atividade, bairro,
                   CASE WHEN flag_mei_ei THEN NULL ELSE logradouro END AS logradouro,
                   CASE WHEN flag_mei_ei THEN NULL ELSE numero END AS numero,
                   lat, lon, metodo_geo
            FROM estabelecimentos
            WHERE {where}
            ORDER BY (metodo_geo = 'endereco_cnefe') DESC, data_inicio_atividade DESC NULLS LAST
            LIMIT {int(limite)}
            """,
            params,
        ))
    return {"total": int(total), "limite": limite, "itens": itens}


def densidade_municipal(store: Store, filtros: dict[str, Any], resolucao: int):
    """Conta todas as empresas do recorte antes do limite de marcadores."""
    import h3
    coluna = "h3_r7" if resolucao == 7 else "h3_r8"
    where, args = _where({**filtros, "somente_pontos": True})
    with store._lock:
        rows = store.con.execute(
            f"SELECT {coluna}, count(*) FROM estabelecimentos WHERE {where} GROUP BY 1",
            args,
        ).fetchall()
    rows = [(cell, count) for cell, count in rows if cell and h3.is_valid_cell(cell)]
    return {
        "ids": [cell for cell, _ in rows],
        "valores": [count / h3.cell_area(cell, unit="km^2") for cell, count in rows],
        "contagens": [count for _, count in rows],
    }
