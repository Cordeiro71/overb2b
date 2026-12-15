"""Consultas parametrizadas em DuckDB. Geometria não entra no vetor de valores."""

from __future__ import annotations

import math
import os
import re
import threading
from tempfile import TemporaryDirectory
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb
import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.ipc as ipc

from .curadoria import Curadoria
from ..datapack import RELEASE, VERSAO, garantir_territorio
from .politica import (
    ano_permitido,
    classificar_selo,
    coluna_proibida,
    fonte_proibida,
    redigir_texto,
)
from .rotulos import NOMES_UF, TABELA_NIVEL, descricao, nome_uf, rotulo
from .unidade import AjusteUnidade, classificar_unidade, normalizacoes_validas

ESTRUTURAIS = {
    "lat",
    "lon",
    "cod_uf",
    "cod_municipio_ibge",
    "cell_id",
    "cell_id_r7",
    "cod_municipio_dominante",
    "cod_setor_dominante",
}

NIVEIS: dict[str, dict[str, str]] = {
    "uf": {
        "tabela": "perfil_uf",
        "id": "sigla_uf",
        "nome": "sigla_uf",
        "uf": "sigla_uf",
        "pop": "pop_censo2022",
        "arquivo": "perfil_uf.parquet",
    },
    "municipio": {
        "tabela": "perfil_municipio",
        "id": "cod_municipio_ibge",
        "nome": "nome_municipio",
        "uf": "sigla_uf",
        "pop": "COALESCE(pop_censo2022, pop_estimada_2025)",
        "arquivo": "perfil_municipio.parquet",
    },
    "h3r7": {
        "tabela": "perfil_grade_h3r7",
        "id": "cell_id",
        "nome": "COALESCE(nome_bairro_dominante, cell_id)",
        "uf": "sigla_uf",
        "pop": "pop_est",
        "arquivo": "perfil_grade_h3r7.parquet",
    },
    "h3r8": {
        "tabela": "perfil_grade_h3r8",
        "id": "cell_id",
        "nome": "COALESCE(nome_bairro_dominante, cell_id)",
        "uf": "sigla_uf",
        "pop": "pop_est",
        "arquivo": "perfil_grade_h3r8.parquet",
    },
}

# Os números que abrem a ficha. Os nomes vão sem a data: "pop_estimada" casa com pop_estimada_2026 e, na próxima
# entrega dos dados, com pop_estimada_2027. Havendo mais de uma edição, vale a mais recente.
RESUMO_LUGAR = (
    "pop_estimada",
    "domicilios_part_ocupados",
    "renda_media_responsavel",
    "indice_poder_consumo",
    "estab_ativos",
    "aberturas_12m",
    "caged_estoque",
    "pib",
)
_DATA_NO_NOME = re.compile(r"_(19|20)\d{2}(_?\d{2})?(?=_|$)")


def _sem_data(indicador: str) -> str:
    return _DATA_NO_NOME.sub("", indicador)


def _resumo(campos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Escolhe, entre os campos de um lugar, os do resumo: um por item da lista, na ordem dela, e só com valor."""
    saida = []
    for base in RESUMO_LUGAR:
        edicoes = [c for c in campos if c["valor"] is not None and (c["indicador"] == base or _sem_data(c["indicador"]) == base)]
        if edicoes:
            saida.append(max(edicoes, key=lambda c: c["indicador"]))
    return saida


# O que abre cada tema da ficha, na ordem de leitura. Mesma regra do resumo: nomes sem a data, vale a edição mais recente.
PRINCIPAIS_TEMA: dict[str, tuple[str, ...]] = {
    "População e domicílios": ("pop_estimada", "pop_censo2022", "densidade_hab_km2", "domicilios_part_ocupados", "share_pop_urbana", "amostra22_pct_superior_25m"),
    "Renda e consumo": ("renda_media_responsavel", "massa_renda_mensal_rs", "indice_poder_consumo", "ans_cobertura_plano_medico_pct"),
    "Empresas": ("estab_ativos", "aberturas_12m", "aberturas_12m_por_mil_hab", "meis_novos_12m", "empresas_nao_mei_novas_12m"),
    "Trabalho e emprego": ("caged_estoque", "caged_saldo_12m", "caged_var_pct_12m", "caged_empregos_formais_por_100hab", "amostra22_pct_carteira_assinada", "amostra22_nivel_ocupacao"),
    "Economia e setor público": ("pib", "pib_per_capita_ibge", "cresc_pib_nominal", "ifdm", "capag_nota", "comex_exp_fob_usd"),
    "Finanças e crédito": ("estban_credito", "estban_poupanca", "bcb_agencias", "pix_pago_pf_per_capita_12m", "pix_recebedores_pj_medio_mes"),
    "Educação": ("ideb_ai_publica", "ideb_af_publica", "ideb_em_publica", "matriculas_basica", "escolas_ativas", "escolas_privadas"),
    "Saúde": ("estab_saude", "estab_saude_privados", "clinicas", "consultorios", "sih_internacoes_por_mil_hab_12m", "sim_obitos_por_mil_hab"),
    "Mobilidade e transporte": ("frota_total", "frota_autos_por_mil_hab", "frota_cresc_pct", "frota_idade_media_anos", "n_acidentes_prf_12m"),
    "Energia, telecom e saneamento": ("acessos_blf", "share_fibra", "movel_share_5g", "cob_5g_pct_moradores", "gd_n_sistemas", "sinisa_atend_esgoto_pop_total_pct"),
    "Segurança": ("atlas_taxa_homicidios_100k", "sinesp_homicidios", "sinesp_roubos_furtos", "sinesp_feminicidios"),
    "Agro e meio ambiente": ("pam_valor_producao_mil", "pam_principal_cultura", "pam_area_colhida_ha", "ppm_bovinos", "mb_pct_agropecuaria"),
}


def _principais(tema: str, campos: list[dict[str, Any]], limite: int = 6) -> list[str]:
    """Os indicadores que abrem um tema (só os que têm valor). Tema sem lista: os primeiros com valor."""
    com_valor = [c for c in campos if c["valor"] is not None]
    escolhidos: list[str] = []
    for base in PRINCIPAIS_TEMA.get(tema, ()):
        edicoes = [c["indicador"] for c in com_valor if c["indicador"] == base or _sem_data(c["indicador"]) == base]
        if edicoes and max(edicoes) not in escolhidos:
            escolhidos.append(max(edicoes))
    return (escolhidos or [c["indicador"] for c in com_valor])[:limite]


def _temas(temas: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    return [{"tema": tema, "principais": _principais(tema, itens), "indicadores": itens} for tema, itens in sorted(temas.items(), key=lambda par: par[0])]


# Destaques em frase direta: só medidas relativas (por habitante, índice, variação), que não dependem do tamanho.
DESTAQUES = (
    ("aberturas_12m_por_mil_hab", "Abre mais empresas por habitante do que {p}% dos municípios do país."),
    ("indice_poder_consumo", "Poder de consumo maior que o de {p}% dos municípios do país."),
    ("caged_var_pct_12m", "O emprego com carteira cresce mais rápido do que em {p}% dos municípios."),
    ("renda_media_responsavel", "Renda média maior que a de {p}% dos municípios do país."),
)


def _aspas(ident: str) -> str:
    if not ident.replace("_", "").isalnum():
        raise ValueError(ident)
    return '"' + ident.replace('"', "") + '"'


def _vazio(v: Any) -> bool:
    if v is None:
        return True
    try:
        return bool(pd.isna(v))
    except (TypeError, ValueError):
        return False


def _num(v: Any) -> float | None:
    if v is None:
        return None
    try:
        if pd.isna(v):
            return None
    except TypeError:
        pass
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return f


def _json(v: Any) -> Any:
    if v is None:
        return None
    if isinstance(v, str):
        return redigir_texto(v)
    if isinstance(v, bool):
        return v
    n = _num(v)
    if n is not None or (isinstance(v, float)):
        return n
    try:
        if pd.isna(v):
            return None
    except TypeError:
        pass
    return redigir_texto(str(v))


@dataclass
class IndicadorMeta:
    tabela: str
    indicador: str
    tema: str
    tipo_dado: str
    fonte: str
    url: str | None
    ano_ref: str
    selo: str
    selo_texto: str
    granularidade: str | None
    metodo: str | None
    agregacao_uf: str | None
    data_download: str | None
    ajuste: AjusteUnidade
    numerico: bool
    normalizacoes: list[str]
    nome_catalogo: str | None = None
    nome_com_unidade: str | None = None
    descricao_catalogo: str | None = None
    nome_curado: str | None = None
    nome_curto: str | None = None
    descricao_curada: str | None = None
    periodo: str | None = None
    ocultar: bool = False
    revisar: bool = False

    def publico(self) -> dict[str, Any]:
        nivel = TABELA_NIVEL.get(self.tabela)
        if self.nome_curado:
            rotulo_txt = self.nome_curado
            curto = self.nome_curto or self.nome_curado
            descricao_txt = self.descricao_curada or ""
            periodo = self.periodo or self.ano_ref
        else:
            rotulo_txt = rotulo(self.indicador, self.ajuste.unidade_exibicao, self.tema)
            descricao_txt = descricao(self.indicador, self.ajuste.unidade_exibicao, self.tema)
            curto = rotulo_txt if len(rotulo_txt) <= 30 else rotulo_txt[:27].rstrip() + "…"
            periodo = self.ano_ref
        return {
            "tabela": self.tabela,
            "nivel": nivel,
            "indicador": self.indicador,
            "rotulo": rotulo_txt,
            "rotulo_curto": curto,
            "descricao": descricao_txt,
            "periodo": periodo,
            "revisar": self.revisar,
            "tema": self.tema or "Outros",
            "fonte": self.fonte,
            "url": self.url,
            "ano_ref": self.ano_ref,
            "selo": self.selo,
            "selo_texto": self.selo_texto,
            "unidade": self.ajuste.unidade_exibicao,
            "unidade_catalogo": self.ajuste.unidade_catalogo,
            "nota_unidade": self.ajuste.nota,
            "fator": self.ajuste.fator,
            "granularidade": self.granularidade,
            "metodo": self.metodo,
            "agregacao_uf": self.agregacao_uf,
            "data_download": self.data_download,
            "numerico": self.numerico,
            "normalizacoes": self.normalizacoes,
            "mapa": (not self.ocultar) and self.numerico and self.indicador not in ESTRUTURAIS and self.ajuste.unidade_catalogo not in {
                "código",
                "texto",
                "texto/código",
                "data",
                "graus decimais",
            },
        }


class Store:
    def __init__(self, data_dir: Path):
        self.data_dir = data_dir
        self.temp = TemporaryDirectory(prefix="overb2b-territory-")
        self.con = duckdb.connect(config={"temp_directory": self.temp.name})
        self.con.execute("SET memory_limit='1GB'")
        self.con.execute("SET threads=2")
        # A conexão lê só os Parquet desta pasta, com nome validado na allowlist.
        # enable_external_access fica ligado porque o DuckDB precisa varrer o
        # Parquet da release (H3 não cabe inteiro na memória). Não há endpoint de SQL.
        self._lock = threading.Lock()
        self._cache: dict[tuple, Any] = {}
        for nivel, spec in NIVEIS.items():
            path = self._arquivo(spec["arquivo"])
            self.con.execute(
                f"CREATE VIEW {spec['tabela']} AS "
                f"SELECT * FROM read_parquet('{path}')"
            )
        for tabela, arquivo in (
            ("serie_municipio", "serie_municipio.parquet"),
            ("serie_uf", "serie_uf.parquet"),
            ("setor_h3r7", "setor_h3r7.parquet"),
            ("setor_h3r8", "setor_h3r8.parquet"),
        ):
            if (self.data_dir / arquivo).exists():
                path = self._arquivo(arquivo)
                self.con.execute(f"CREATE VIEW {tabela} AS SELECT * FROM read_parquet('{path}')")
        self.curadoria = Curadoria.carregar(self.data_dir / "rotulos_curados.csv")
        self.catalogo = self._carregar_catalogo()
        self.por_chave = {(m.tabela, m.indicador): m for m in self.catalogo}
        self.mun = self._df("perfil_municipio")
        self.uf = self._df("perfil_uf")
        if "cod_municipio_ibge" in self.mun.columns:
            self.mun["cod_municipio_ibge"] = (
                self.mun["cod_municipio_ibge"].astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(7)
            )
            self.mun = self.mun.set_index("cod_municipio_ibge", drop=False)
        if "sigla_uf" in self.uf.columns:
            self.uf["sigla_uf"] = self.uf["sigla_uf"].astype(str)
            self.uf = self.uf.set_index("sigla_uf", drop=False)
        self._medias_mun = self._precomputar_medias(self.mun)
        # montados no primeiro uso e guardados: os dados não mudam com o serviço no ar
        self._ordenados_cache: dict[tuple[str, str | None], np.ndarray] = {}
        self._distribuicao_cache: dict[str, dict[str, float] | None] = {}
        self._agregado_cache: dict[str, tuple[pd.Series, float | None]] = {}
        self._busca_nomes = self._indice_busca()

    def close(self) -> None:
        self.con.close()
        self.temp.cleanup()

    def _arquivo(self, nome: str) -> str:
        path = (self.data_dir / nome).resolve()
        if path.parent != self.data_dir.resolve() or not path.exists():
            raise RuntimeError(f"Arquivo de dados inválido: {nome}")
        return path.as_posix().replace("'", "''")

    def _df(self, tabela: str) -> pd.DataFrame:
        with self._lock:
            return self.con.execute(f"SELECT * FROM {tabela}").fetchdf()

    def _carregar_catalogo(self) -> list[IndicadorMeta]:
        path = self._arquivo("indicador_catalogo.parquet")
        with self._lock:
            frame = self.con.execute(
                f"SELECT * FROM read_parquet('{path}') WHERE tabela IN "
                "('perfil_uf','perfil_municipio','perfil_grade_h3r7','perfil_grade_h3r8')"
            ).fetchdf()
        # Distribuição só de UF e município, para separar fração de percentual.
        with self._lock:
            mun = self.con.execute("SELECT * FROM perfil_municipio").fetchdf()
            ufs = self.con.execute("SELECT * FROM perfil_uf").fetchdf()
        quadros = {"perfil_municipio": mun, "perfil_uf": ufs}
        saida: list[IndicadorMeta] = []
        for row in frame.itertuples(index=False):
            indicador = str(row.indicador)
            tabela = str(row.tabela)
            fonte = "" if pd.isna(row.fonte) else str(row.fonte)
            if coluna_proibida(indicador) or fonte_proibida(fonte):
                continue
            ano = "" if pd.isna(row.ano_ref) else str(row.ano_ref)
            if not ano_permitido(ano):
                continue
            tipo = "" if pd.isna(row.tipo_dado) else str(row.tipo_dado)
            numerico = tipo.upper() in {"DOUBLE", "BIGINT", "INTEGER", "FLOAT", "HUGEINT"}
            unidade = None if pd.isna(row.unidade) else str(row.unidade)
            vmin = _num(row.valor_min)
            vmax = _num(row.valor_max)
            p50 = p95 = None
            if numerico and unidade == "%" and tabela in quadros and indicador in quadros[tabela].columns:
                serie = pd.to_numeric(quadros[tabela][indicador], errors="coerce").dropna()
                if not serie.empty:
                    p50 = float(serie.quantile(0.5))
                    p95 = float(serie.quantile(0.95))
            ajuste = classificar_unidade(
                indicador,
                unidade,
                valor_min=vmin,
                valor_max=vmax,
                p50=p50,
                p95=p95,
            )
            cura = self.curadoria.obter(tabela, indicador)
            if cura:
                unidade_exibicao = cura.unidade or ajuste.unidade_exibicao
                nota = ajuste.nota
                if cura.fator != 1 and unidade_exibicao == "%":
                    nota = "O arquivo guarda fração entre 0 e 1. A curadoria manda mostrar percentual (valor × 100)."
                elif cura.unidade and cura.unidade != ajuste.unidade_exibicao:
                    nota = None
                ajuste = AjusteUnidade(
                    unidade_exibicao=unidade_exibicao,
                    fator=cura.fator,
                    nota=nota,
                    unidade_catalogo=ajuste.unidade_catalogo,
                )
            selo_texto = "" if pd.isna(row.medido_ou_estimado) else str(row.medido_ou_estimado)
            campos = row._asdict() if hasattr(row, "_asdict") else {}

            def texto(chave: str) -> str | None:
                valor = campos.get(chave)
                if valor is None or (isinstance(valor, float) and pd.isna(valor)):
                    return None
                try:
                    if pd.isna(valor):
                        return None
                except TypeError:
                    pass
                bruto = str(valor).strip()
                return bruto or None

            saida.append(
                IndicadorMeta(
                    tabela=tabela,
                    indicador=indicador,
                    tema=(cura.tema if cura and cura.tema else ("" if pd.isna(row.tema) else str(row.tema))),
                    tipo_dado=tipo,
                    fonte=fonte or "Fonte não informada no catálogo",
                    url=None if pd.isna(row.url) or not str(row.url).strip() else str(row.url).strip(),
                    ano_ref=ano or "não informado",
                    selo=classificar_selo(selo_texto),
                    selo_texto=selo_texto or "não informado",
                    granularidade=None if pd.isna(row.granularidade_origem) else str(row.granularidade_origem),
                    metodo=None if pd.isna(row.metodo_vinculacao) else str(row.metodo_vinculacao),
                    agregacao_uf=None if pd.isna(row.agregacao_uf) else str(row.agregacao_uf),
                    data_download=None if pd.isna(row.data_download) else str(row.data_download),
                    ajuste=ajuste,
                    numerico=numerico,
                    normalizacoes=normalizacoes_validas(
                        indicador,
                        ajuste.unidade_catalogo,
                        ajuste.unidade_exibicao,
                    ) if numerico else ["total"],
                    nome_catalogo=texto("nome"),
                    nome_com_unidade=texto("nome_com_unidade"),
                    descricao_catalogo=texto("descricao"),
                    nome_curado=None if cura is None else cura.nome,
                    nome_curto=None if cura is None else cura.nome_curto,
                    descricao_curada=None if cura is None else cura.descricao,
                    periodo=None if cura is None else cura.periodo,
                    ocultar=False if cura is None else cura.ocultar,
                    revisar=False if cura is None else cura.revisar,
                )
            )
        return saida

    def _precomputar_medias(self, df: pd.DataFrame) -> dict[str, Any]:
        self._mediana_br = pd.Series(dtype=float)
        self._mediana_uf = pd.DataFrame()
        if "sigla_uf" not in df.columns:
            return {"br": {}, "uf": {}}
        numericos = []
        for meta in self.catalogo:
            if meta.tabela == "perfil_municipio" and meta.numerico and meta.indicador in df.columns:
                numericos.append(meta.indicador)
        if not numericos:
            return {"br": {}, "uf": {}}
        bloco = df[numericos].apply(pd.to_numeric, errors="coerce")
        agrupado = bloco.groupby(df["sigla_uf"].to_numpy())
        self._mediana_br = bloco.median(numeric_only=True)
        self._mediana_uf = agrupado.median(numeric_only=True)
        return {
            "br": bloco.mean(numeric_only=True),
            "uf": agrupado.mean(numeric_only=True),
        }

    def _indice_busca(self) -> pd.DataFrame:
        if self.mun.empty:
            return self.mun
        import unicodedata

        def norm(texto: str) -> str:
            base = unicodedata.normalize("NFD", texto or "")
            return "".join(c for c in base if unicodedata.category(c) != "Mn").lower()

        out = self.mun[["cod_municipio_ibge", "nome_municipio", "sigla_uf", "lat", "lon"]].copy()
        if "pop_censo2022" in self.mun.columns:
            out["pop"] = pd.to_numeric(self.mun["pop_censo2022"], errors="coerce")
        else:
            out["pop"] = 0
        out["chave"] = out["nome_municipio"].astype(str).map(norm)
        return out

    def mediana(self, nivel: str, indicador: str, uf: str | None = None) -> dict[str, Any]:
        meta = self.meta_indicador(nivel, indicador)
        fator = float(meta.ajuste.fator)
        spec = NIVEIS[nivel]
        mediana_br = mediana_uf = None
        if nivel == "municipio" and hasattr(self, "_mediana_br"):
            mediana_br = _num(self._mediana_br.get(indicador)) if len(self._mediana_br) else None
            if uf and len(self._mediana_uf):
                try:
                    mediana_uf = _num(self._mediana_uf.at[uf, indicador])
                except (KeyError, TypeError):
                    mediana_uf = None
        elif nivel == "uf" and indicador in self.uf.columns:
            serie = pd.to_numeric(self.uf[indicador], errors="coerce").dropna()
            mediana_br = _num(serie.median()) if not serie.empty else None
            if uf and indicador in self.uf.columns:
                try:
                    mediana_uf = _num(pd.to_numeric(self.uf[indicador], errors="coerce").get(uf))
                except (KeyError, TypeError):
                    mediana_uf = None
        else:
            chave = ("mediana", nivel, indicador, uf or "")
            cached = self._cache_get(chave)
            if cached is not None:
                return cached
            coluna = _aspas(indicador)
            where = ""
            params: list[Any] = []
            if uf and "sigla_uf" in self._colunas(spec["tabela"]):
                where = " WHERE sigla_uf = ?"
                params.append(uf)
            with self._lock:
                br = self.con.execute(
                    f"SELECT quantile_cont(TRY_CAST({coluna} AS DOUBLE), 0.5) FROM {spec['tabela']}",
                ).fetchone()
                uf_row = None
                if uf:
                    uf_row = self.con.execute(
                        f"SELECT quantile_cont(TRY_CAST({coluna} AS DOUBLE), 0.5) FROM {spec['tabela']}{where}",
                        params,
                    ).fetchone()
            mediana_br = _num(br[0]) if br else None
            mediana_uf = _num(uf_row[0]) if uf_row else None
            saida = self._mediana_publica(meta, mediana_br, mediana_uf, fator, uf)
            self._cache_set(chave, saida)
            return saida
        return self._mediana_publica(meta, mediana_br, mediana_uf, fator, uf)

    def _colunas(self, tabela: str) -> set[str]:
        chave = ("colunas", tabela)
        cached = self._cache_get(chave)
        if cached is not None:
            return cached
        with self._lock:
            linhas = self.con.execute(f"DESCRIBE SELECT * FROM {tabela} LIMIT 0").fetchall()
        nomes = {str(linha[0]) for linha in linhas}
        self._cache_set(chave, nomes)
        return nomes

    def _mediana_publica(self, meta: IndicadorMeta, br: float | None, uf_valor: float | None, fator: float, uf: str | None) -> dict[str, Any]:
        pub = meta.publico()
        return {
            "indicador": meta.indicador,
            "rotulo": pub["rotulo"],
            "unidade": pub["unidade"],
            "ano_ref": pub["ano_ref"],
            "mediana_br": None if br is None else br * fator,
            "mediana_uf": None if uf_valor is None else uf_valor * fator,
            "uf": uf,
        }

    def meta_indicador(self, nivel: str, indicador: str) -> IndicadorMeta:
        spec = NIVEIS[nivel]
        meta = self.por_chave.get((spec["tabela"], indicador))
        if meta is None or not meta.numerico:
            raise KeyError(indicador)
        return meta

    def listar_indicadores(
        self,
        *,
        nivel: str | None,
        tema: str | None,
        q: str | None,
        somente_mapa: bool,
    ) -> list[dict[str, Any]]:
        termos = (q or "").strip().lower()
        tema_f = (tema or "").strip().lower()
        saida = []
        for meta in self.catalogo:
            if meta.ocultar:
                continue
            if nivel and TABELA_NIVEL.get(meta.tabela) != nivel:
                continue
            pub = meta.publico()
            if somente_mapa and not pub["mapa"]:
                continue
            if tema_f and tema_f not in (pub["tema"] or "").lower():
                continue
            if termos:
                alvo = " ".join(
                    [
                        pub["rotulo"],
                        pub.get("rotulo_curto") or "",
                        pub.get("descricao") or "",
                        pub["tema"] or "",
                    ]
                ).lower()
                if termos not in alvo:
                    continue
            saida.append(pub)
        saida.sort(key=lambda item: (item["tema"], item["rotulo"]))
        return saida

    def ufs(self) -> list[dict[str, Any]]:
        if self.uf.empty:
            return []
        # sigla_uf é o índice e também a coluna. sort_values nesse nome é ambíguo.
        quadro = self.uf.sort_index()
        linhas = []
        for sigla, row in quadro.iterrows():
            regiao = row["regiao"] if "regiao" in row.index else None
            cod = row["cod_uf"] if "cod_uf" in row.index else None
            linhas.append(
                {
                    "sigla_uf": str(sigla),
                    "nome": nome_uf(str(sigla)),
                    "regiao": None if _vazio(regiao) else str(regiao),
                    "cod_uf": None if _vazio(cod) else str(cod).replace(".0", ""),
                }
            )
        return linhas

    def _expr_valor(self, meta: IndicadorMeta, nivel: str, normalizar: str) -> str:
        if normalizar not in meta.normalizacoes:
            raise ValueError(normalizar)
        col = _aspas(meta.indicador)
        base = f"(TRY_CAST({col} AS DOUBLE) * {float(meta.ajuste.fator)})"
        spec = NIVEIS[nivel]
        if normalizar == "por_km2":
            return f"{base} / NULLIF(TRY_CAST(area_km2 AS DOUBLE), 0)"
        if normalizar == "per_capita":
            return f"{base} / NULLIF(TRY_CAST({spec['pop']} AS DOUBLE), 0)"
        return base

    def _cache_get(self, chave: tuple) -> Any | None:
        return self._cache.get(chave)

    def _cache_set(self, chave: tuple, valor: Any) -> None:
        if len(self._cache) > 96:
            self._cache.pop(next(iter(self._cache)))
        self._cache[chave] = valor

    def valores(
        self,
        *,
        nivel: str,
        indicador: str,
        normalizar: str,
        uf: str | None,
        bbox: tuple[float, float, float, float] | None,
        limite: int | None,
    ) -> dict[str, Any]:
        meta = self.meta_indicador(nivel, indicador)
        if nivel.startswith("h3"):
            if bbox is None:
                raise ValueError("bbox")
            min_lon, min_lat, max_lon, max_lat = bbox
            if (max_lon - min_lon) > (12 if nivel == "h3r7" else 4) or (
                max_lat - min_lat
            ) > (12 if nivel == "h3r7" else 4):
                raise ValueError("bbox_grande")
            limite = min(limite or 80000, 80000)
        else:
            limite = min(limite or 20000, 20000)
        chave = (nivel, indicador, normalizar, uf, None if bbox is None else tuple(round(x, 2) for x in bbox), limite)
        cached = self._cache_get(chave)
        if cached is not None:
            return cached
        spec = NIVEIS[nivel]
        expr = self._expr_valor(meta, nivel, normalizar)
        where = ["TRUE"]
        params: list[Any] = []
        if uf:
            where.append(f"{_aspas(spec['uf'])} = ?")
            params.append(uf)
        if bbox is not None:
            min_lon, min_lat, max_lon, max_lat = bbox
            where.append("lon BETWEEN ? AND ? AND lat BETWEEN ? AND ?")
            params.extend([min_lon, max_lon, min_lat, max_lat])
        sql = (
            f"SELECT {_aspas(spec['id'])}::VARCHAR AS id, {expr} AS valor, "
            f"{spec['nome']}::VARCHAR AS rotulo, {_aspas(spec['uf'])}::VARCHAR AS sigla_uf "
            f"FROM {spec['tabela']} WHERE {' AND '.join(where)} "
            f"ORDER BY 1 LIMIT {int(limite)}"
        )
        with self._lock:
            frame = self.con.execute(sql, params).fetchdf()
        ids = [str(x) for x in frame["id"].tolist()]
        valores = [_num(v) for v in frame["valor"].tolist()]
        rotulos = [None if pd.isna(v) else redigir_texto(str(v)) for v in frame["rotulo"].tolist()]
        siglas = [None if pd.isna(v) else str(v) for v in frame["sigla_uf"].tolist()]
        pacote = {
            "ids": ids,
            "valores": valores,
            "rotulos": rotulos,
            "siglas": siglas,
            "truncado": len(ids) >= limite and nivel.startswith("h3"),
            "meta_ind": meta,
        }
        self._cache_set(chave, pacote)
        return pacote

    def valores_arrow(self, pacote: dict[str, Any]) -> bytes:
        tabela = pa.table(
            {
                "id": pa.array(pacote["ids"], type=pa.string()),
                "valor": pa.array(pacote["valores"], type=pa.float64()),
                "rotulo": pa.array([r or "" for r in pacote["rotulos"]], type=pa.string()),
                "sigla": pa.array([s or "" for s in pacote["siglas"]], type=pa.string()),
            }
        )
        sink = pa.BufferOutputStream()
        with ipc.new_file(sink, tabela.schema) as writer:
            writer.write_table(tabela)
        return sink.getvalue().to_pybytes()

    def ranking(
        self,
        *,
        nivel: str,
        indicador: str,
        normalizar: str,
        uf: str | None,
        pop_min: float | None,
        pop_max: float | None,
        ordem: str,
        limite: int,
    ) -> tuple[list[dict[str, Any]], IndicadorMeta]:
        meta = self.meta_indicador(nivel, indicador)
        spec = NIVEIS[nivel]
        expr = self._expr_valor(meta, nivel, normalizar)
        direcao = "ASC" if ordem == "asc" else "DESC"
        mun_expr = "NULL"
        if nivel.startswith("h3"):
            mun_expr = "cod_municipio_dominante::VARCHAR"
        elif nivel == "municipio":
            mun_expr = "cod_municipio_ibge::VARCHAR"
        sql = f"""
        WITH base AS (
          SELECT
            {_aspas(spec['id'])}::VARCHAR AS id,
            {spec['nome']}::VARCHAR AS nome,
            {_aspas(spec['uf'])}::VARCHAR AS sigla_uf,
            TRY_CAST({spec['pop']} AS DOUBLE) AS pop,
            TRY_CAST(area_km2 AS DOUBLE) AS area_km2,
            TRY_CAST(lat AS DOUBLE) AS lat,
            TRY_CAST(lon AS DOUBLE) AS lon,
            {mun_expr} AS cod_municipio,
            {expr} AS valor
          FROM {spec['tabela']}
        ),
        pontuado AS (
          SELECT *,
            CASE WHEN valor IS NULL THEN NULL
                 ELSE 100.0 * cume_dist() OVER (ORDER BY valor)
            END AS percentil_br
          FROM base
        )
        SELECT * FROM pontuado
        WHERE valor IS NOT NULL
          AND (? IS NULL OR sigla_uf = ?)
          AND (? IS NULL OR pop >= ?)
          AND (? IS NULL OR pop <= ?)
        ORDER BY valor {direcao}
        LIMIT {int(limite)}
        """
        params = [uf, uf, pop_min, pop_min, pop_max, pop_max]
        with self._lock:
            frame = self.con.execute(sql, params).fetchdf()
        linhas = []
        for i, row in enumerate(frame.itertuples(index=False), start=1):
            nome = None if pd.isna(row.nome) else redigir_texto(str(row.nome))
            if nivel == "uf":
                nome = nome_uf(nome)
            if nivel.startswith("h3") and row.cod_municipio and not pd.isna(row.cod_municipio):
                cod = str(row.cod_municipio).zfill(7)
                if cod in self.mun.index:
                    cidade = str(self.mun.at[cod, "nome_municipio"])
                    uf_sigla = str(row.sigla_uf) if not pd.isna(row.sigla_uf) else ""
                    extra = f"{cidade}-{uf_sigla}" if uf_sigla else cidade
                    nome = f"{nome} · {extra}" if nome else extra
            linhas.append(
                {
                    "posicao": i,
                    "id": str(row.id),
                    "nome": nome,
                    "sigla_uf": None if pd.isna(row.sigla_uf) else str(row.sigla_uf),
                    "cod_municipio": None if pd.isna(row.cod_municipio) else str(row.cod_municipio).zfill(7),
                    "valor": _num(row.valor),
                    "pop": _num(row.pop),
                    "area_km2": _num(row.area_km2),
                    "percentil_br": _num(row.percentil_br),
                    "lat": _num(row.lat),
                    "lon": _num(row.lon),
                }
            )
        return linhas, meta

    def buscar(self, q: str, limite: int) -> list[dict[str, Any]]:
        """Estados e municípios pelo nome: a cidade de nome idêntico, os estados, quem começa com o texto, e o resto por população."""
        import unicodedata

        def norm(texto: str) -> str:
            base = unicodedata.normalize("NFD", texto or "")
            return "".join(c for c in base if unicodedata.category(c) != "Mn").lower().strip()

        chave = norm(q)
        if len(chave) < 2:
            return []
        linhas: list[dict[str, Any]] = []
        exatos: list[dict[str, Any]] = []
        for sigla in self.uf.index if not self.uf.empty else []:
            nome = NOMES_UF.get(str(sigla))
            if nome and (chave == str(sigla).lower() or (len(chave) >= 3 and norm(nome).startswith(chave))):
                row = self.uf.loc[sigla]
                linhas.append(
                    {
                        "nivel": "uf",
                        "id": str(sigla),
                        "nome": nome,
                        "sigla_uf": str(sigla),
                        "lat": _num(row["lat"]) if "lat" in row else None,
                        "lon": _num(row["lon"]) if "lon" in row else None,
                    }
                )
        if self._busca_nomes.empty:
            return linhas[:limite]
        mascara = self._busca_nomes["chave"].str.contains(chave, regex=False)
        if chave.isdigit():
            mascara = mascara | self._busca_nomes["cod_municipio_ibge"].astype(str).str.startswith(chave)
        achados = self._busca_nomes.loc[mascara]
        achados = achados.assign(comeca=achados["chave"].str.startswith(chave)).sort_values(["comeca", "pop"], ascending=[False, False])
        for row in achados.head(max(0, limite - len(linhas))).itertuples(index=False):
            (exatos if row.chave == chave else linhas).append(
                {
                    "nivel": "municipio",
                    "id": str(row.cod_municipio_ibge),
                    "nome": redigir_texto(str(row.nome_municipio)),
                    "sigla_uf": str(row.sigla_uf),
                    "lat": _num(row.lat),
                    "lon": _num(row.lon),
                }
            )
        return exatos + linhas

    def _ordenados(self, indicador: str, sigla: str | None = None) -> np.ndarray:
        """Valores válidos de um indicador municipal em ordem crescente, do país ou de um estado."""
        chave = (indicador, sigla)
        arr = self._ordenados_cache.get(chave)
        if arr is None:
            col = pd.to_numeric(self.mun[indicador], errors="coerce")
            if sigla is not None:
                col = col[(self.mun["sigla_uf"] == sigla).to_numpy()]
            arr = np.sort(col.dropna().to_numpy(dtype=float))
            self._ordenados_cache[chave] = arr
        return arr

    @staticmethod
    def _posicao(arr: np.ndarray, valor: float | None) -> tuple[float | None, int | None, int]:
        """Percentil (quantos % ficam no valor ou abaixo), posição (1 = maior) e total de lugares com dado."""
        n = int(len(arr))
        if valor is None or n == 0:
            return None, None, n
        ate = int(np.searchsorted(arr, valor, side="right"))
        return ate * 100.0 / n, n - ate + 1, n

    def _distribuicao_br(self, indicador: str, fator: float) -> dict[str, Any] | None:
        if indicador not in self._distribuicao_cache:
            arr = self._ordenados(indicador)
            if len(arr) == 0:
                self._distribuicao_cache[indicador] = None
            else:
                p25, p50, p75 = (float(v) for v in np.quantile(arr, [0.25, 0.5, 0.75]))
                self._distribuicao_cache[indicador] = {"min": float(arr[0]), "p25": p25, "p50": p50, "p75": p75, "max": float(arr[-1])}
        base = self._distribuicao_cache[indicador]
        return None if base is None else {k: v * fator for k, v in base.items()}

    def _percentil(self, serie: pd.Series, valor: float | None) -> float | None:
        if valor is None:
            return None
        s = pd.to_numeric(serie, errors="coerce").dropna()
        if s.empty:
            return None
        return float((s <= valor).sum() * 100.0 / len(s))

    def _campo(self, meta: IndicadorMeta, valor_bruto: Any, *, percentil_uf: float | None, percentil_br: float | None, comparacao: dict | None) -> dict[str, Any]:
        if meta.numerico:
            bruto = _num(valor_bruto)
            valor = None if bruto is None else bruto * meta.ajuste.fator
        elif isinstance(valor_bruto, str):
            valor = redigir_texto(valor_bruto)
        else:
            valor = _json(valor_bruto)
            if isinstance(valor, str):
                valor = redigir_texto(valor)
        pub = meta.publico()
        return {
            "indicador": meta.indicador,
            "rotulo": pub["rotulo"],
            "rotulo_curto": pub["rotulo_curto"],
            "descricao": pub["descricao"],
            "periodo": pub["periodo"],
            "revisar": pub["revisar"],
            "valor": valor,
            "unidade": meta.ajuste.unidade_exibicao,
            "unidade_catalogo": meta.ajuste.unidade_catalogo,
            "nota_unidade": meta.ajuste.nota,
            "fonte": meta.fonte,
            "url": meta.url,
            "ano_ref": meta.ano_ref,
            "selo": meta.selo,
            "selo_texto": meta.selo_texto,
            "granularidade": meta.granularidade,
            "metodo": meta.metodo,
            "data_download": meta.data_download,
            "percentil_uf": percentil_uf,
            "percentil_br": percentil_br,
            "posicao_uf": None,
            "posicao_br": None,
            "n_uf": None,
            "n_br": None,
            "mediana_uf": None,
            "mediana_br": None,
            "distribuicao": None,
            "comparacao": comparacao,
        }

    def _comparacao_municipio(self, meta: IndicadorMeta, sigla: str, valor_bruto: float | None) -> dict[str, Any] | None:
        if not meta.numerico or meta.indicador not in self.mun.columns:
            return None
        fator = meta.ajuste.fator
        media_br = _num(self._medias_mun["br"].get(meta.indicador)) if len(self._medias_mun["br"]) else None
        media_uf = None
        try:
            media_uf = _num(self._medias_mun["uf"].at[sigla, meta.indicador])
        except (KeyError, TypeError):
            media_uf = None
        if media_br is not None:
            media_br *= fator
        if media_uf is not None:
            media_uf *= fator
        agreg_uf = agreg_br = None
        if meta.indicador in self.uf.columns:
            if meta.indicador not in self._agregado_cache:
                col = pd.to_numeric(self.uf[meta.indicador], errors="coerce")
                pesos = pd.to_numeric(self.uf["pop_censo2022"], errors="coerce") if "pop_censo2022" in self.uf.columns else None
                total: float | None = None
                if (meta.agregacao_uf or "").lower().startswith("soma"):
                    total = _num(col.sum())
                elif pesos is not None and pesos.fillna(0).sum() > 0:
                    valido = col.notna() & pesos.notna() & (pesos > 0)
                    if valido.any():
                        total = float((col[valido] * pesos[valido]).sum() / pesos[valido].sum())
                else:
                    total = _num(col.mean())
                self._agregado_cache[meta.indicador] = (col, total)
            col_uf, agreg_br = self._agregado_cache[meta.indicador]
            agreg_uf = _num(col_uf.get(sigla))
            if agreg_uf is not None:
                agreg_uf *= fator
            if agreg_br is not None:
                agreg_br *= fator
        valor = None if valor_bruto is None else valor_bruto * fator
        tipo = "soma" if (meta.agregacao_uf or "").lower().startswith("soma") else "media"
        comp: dict[str, Any] = {
            "tipo": tipo,
            "media_municipios_uf": media_uf,
            "media_municipios_br": media_br,
            "agregado_uf": agreg_uf,
            "agregado_br": agreg_br,
            "nota_agregacao": meta.agregacao_uf,
        }
        if valor is not None and media_uf not in (None, 0):
            comp["vezes_media_uf"] = valor / media_uf
        if valor is not None and media_br not in (None, 0):
            comp["vezes_media_br"] = valor / media_br
        if tipo == "soma" and valor is not None:
            if agreg_uf not in (None, 0):
                comp["participacao_uf"] = valor / agreg_uf
            if agreg_br not in (None, 0):
                comp["participacao_br"] = valor / agreg_br
        return comp

    def _posto(self, serie: pd.Series, valor: float | None) -> tuple[int | None, int]:
        s = pd.to_numeric(serie, errors="coerce").dropna()
        if valor is None or s.empty:
            return None, int(len(s))
        return int((s > valor).sum() + 1), int(len(s))

    def _mediana_escala(self, meta: IndicadorMeta, tabela: pd.Series | pd.DataFrame, sigla: str | None = None) -> float | None:
        if tabela is None or (isinstance(tabela, pd.DataFrame) and tabela.empty) or (isinstance(tabela, pd.Series) and tabela.empty):
            return None
        try:
            bruto = tabela[meta.indicador] if sigla is None else tabela.at[sigla, meta.indicador]
        except (KeyError, TypeError):
            return None
        numero = _num(bruto)
        if numero is None:
            return None
        return numero * meta.ajuste.fator

    def _parecidos(self, codigo: str, sigla: str, limite: int = 5) -> list[dict[str, Any]]:
        colunas = [
            c
            for c in (
                "pop_censo2022",
                "renda_media_responsavel",
                "indice_poder_consumo",
                "estab_ativos",
                "densidade_hab_km2",
                "share_pop_urbana",
                "aberturas_12m_por_mil_hab",
            )
            if c in self.mun.columns
        ]
        if len(colunas) < 3 or codigo not in self.mun.index:
            return []
        bloco = self.mun[colunas].apply(pd.to_numeric, errors="coerce")
        z = (bloco - bloco.mean()) / bloco.std(ddof=0).replace(0, pd.NA)
        z = z.fillna(0)
        if codigo not in z.index:
            return []
        alvo = z.loc[codigo]
        dist = ((z - alvo) ** 2).sum(axis=1).pow(0.5)
        dist = dist.drop(index=codigo, errors="ignore")
        if "pop_censo2022" in self.mun.columns:
            pop = pd.to_numeric(self.mun["pop_censo2022"], errors="coerce")
            pop_alvo = _num(pop.get(codigo))
            if pop_alvo and pop_alvo > 0:
                faixa = (pop >= pop_alvo / 4) & (pop <= pop_alvo * 4)
                dist = dist[faixa.reindex(dist.index).fillna(False)]
        if dist.empty:
            return []
        escolhidos = dist.nsmallest(limite)
        saida = []
        for cod, distancia in escolhidos.items():
            linha = self.mun.loc[cod]
            if isinstance(linha, pd.DataFrame):
                linha = linha.iloc[0]
            saida.append(
                {
                    "id": str(cod),
                    "nome": redigir_texto(str(linha["nome_municipio"])),
                    "sigla_uf": str(linha["sigla_uf"]),
                    "distancia": round(float(distancia), 3),
                    "mesma_uf": str(linha["sigla_uf"]) == sigla,
                }
            )
        return saida

    def lugar_municipio(self, codigo: str) -> dict[str, Any] | None:
        if codigo not in self.mun.index:
            return None
        row = self.mun.loc[codigo]
        if isinstance(row, pd.DataFrame):
            row = row.iloc[0]
        sigla = str(row["sigla_uf"])
        temas: dict[str, list[dict[str, Any]]] = {}
        percentis: dict[str, float | None] = {}
        for meta in self.catalogo:
            if meta.ocultar or meta.tabela != "perfil_municipio" or meta.indicador not in self.mun.columns:
                continue
            if meta.indicador in ESTRUTURAIS:
                continue
            bruto = row[meta.indicador]
            p_br = p_uf = None
            comp = None
            if meta.numerico:
                bruto_num = _num(bruto)
                p_br, posto_br, n_br = self._posicao(self._ordenados(meta.indicador), bruto_num)
                p_uf, posto_uf, n_uf = self._posicao(self._ordenados(meta.indicador, sigla), bruto_num)
                percentis[meta.indicador] = p_br
                comp = self._comparacao_municipio(meta, sigla, bruto_num)
                campo = self._campo(meta, bruto, percentil_uf=p_uf, percentil_br=p_br, comparacao=comp)
                campo["posicao_br"] = posto_br
                campo["posicao_uf"] = posto_uf
                campo["n_br"] = n_br
                campo["n_uf"] = n_uf
                campo["mediana_br"] = self._mediana_escala(meta, self._mediana_br)
                campo["mediana_uf"] = self._mediana_escala(meta, self._mediana_uf, sigla)
                campo["distribuicao"] = self._distribuicao_br(meta.indicador, meta.ajuste.fator)
            else:
                campo = self._campo(meta, bruto, percentil_uf=p_uf, percentil_br=p_br, comparacao=comp)
            temas.setdefault(meta.tema or "Outros", []).append(campo)
        resumo = _resumo([campo for itens in temas.values() for campo in itens])
        avisos = []
        pop = _num(row["pop_censo2022"]) if "pop_censo2022" in row else None
        if pop is None:
            avisos.append(
                "Este município não tem população no Censo 2022 (caso de Boa Esperança do Norte, "
                "criado depois). Quando houver, use a população estimada de 2025."
            )
        return {
            "nivel": "municipio",
            "id": codigo,
            "nome": redigir_texto(str(row["nome_municipio"])),
            "sigla_uf": sigla,
            "nome_uf": nome_uf(sigla),
            "regiao": None if "regiao" not in row or pd.isna(row["regiao"]) else str(row["regiao"]),
            "lat": _num(row["lat"]) if "lat" in row else None,
            "lon": _num(row["lon"]) if "lon" in row else None,
            "resumo": resumo,
            "temas": _temas(temas),
            "insights": self._insights(row, percentis, sigla),
            "parecidos": self._parecidos(codigo, sigla),
            "avisos": avisos,
        }

    def _insights(self, row: pd.Series, percentis: dict[str, float | None], sigla: str) -> list[dict[str, Any]]:
        """Até três frases que resumem o lugar para quem não vai ler a ficha inteira."""
        insights = []

        def frase(texto: str, meta: IndicadorMeta) -> None:
            insights.append({"texto": texto, "fonte": meta.fonte, "ano_ref": meta.ano_ref, "selo": meta.selo})

        p_cons = percentis.get("indice_poder_consumo")
        estab_ph = None
        if "estab_ativos" in self.mun.columns and "pop_censo2022" in self.mun.columns:
            pop = pd.to_numeric(self.mun["pop_censo2022"], errors="coerce")
            est = pd.to_numeric(self.mun["estab_ativos"], errors="coerce")
            serie = est / pop.where(pop > 0)
            atual_pop = _num(row.get("pop_censo2022"))
            atual_est = _num(row.get("estab_ativos"))
            atual = None if not atual_pop else (atual_est or 0) / atual_pop
            estab_ph = self._percentil(serie, atual)
        meta_cons = self.por_chave.get(("perfil_municipio", "indice_poder_consumo"))
        if p_cons is not None and estab_ph is not None and p_cons >= 80 and estab_ph <= 40 and meta_cons:
            frase("Poder de consumo alto para poucas empresas por habitante: sinal de mercado pouco atendido.", meta_cons)
        for indicador, modelo in DESTAQUES:
            p = percentis.get(indicador)
            meta = self.por_chave.get(("perfil_municipio", indicador))
            if p is not None and p >= 90 and meta and not meta.ocultar:
                frase(modelo.format(p=min(99, int(p))), meta)
        return insights[:3]

    def lugar_uf(self, sigla: str) -> dict[str, Any] | None:
        if sigla not in self.uf.index:
            return None
        row = self.uf.loc[sigla]
        if isinstance(row, pd.DataFrame):
            row = row.iloc[0]
        temas: dict[str, list[dict[str, Any]]] = {}
        for meta in self.catalogo:
            if meta.ocultar or meta.tabela != "perfil_uf" or meta.indicador not in row.index:
                continue
            if meta.indicador in ESTRUTURAIS:
                continue
            p_br = None
            posto = n_ufs = None
            if meta.numerico:
                serie = pd.to_numeric(self.uf[meta.indicador], errors="coerce")
                valor = _num(row[meta.indicador])
                p_br = self._percentil(serie, valor)
                posto, n_ufs = self._posto(serie, valor)
            campo = self._campo(meta, row[meta.indicador], percentil_uf=None, percentil_br=p_br, comparacao=None)
            # posição entre os estados (27), no mesmo campo que o município usa para a posição no país
            campo["posicao_br"] = posto
            campo["n_br"] = n_ufs
            temas.setdefault(meta.tema or "Outros", []).append(campo)
        resumo = _resumo([campo for itens in temas.values() for campo in itens])
        return {
            "nivel": "uf",
            "id": sigla,
            "nome": nome_uf(sigla) or sigla,
            "nome_uf": nome_uf(sigla) or sigla,
            "sigla_uf": sigla,
            "regiao": None if "regiao" not in row or pd.isna(row["regiao"]) else str(row["regiao"]),
            "lat": _num(row["lat"]) if "lat" in row else None,
            "lon": _num(row["lon"]) if "lon" in row else None,
            "resumo": resumo,
            "temas": _temas(temas),
            "insights": [],
            "avisos": [
                "Valores de UF marcados como média ponderada são aproximação a partir dos municípios, não o número oficial da fonte."
            ],
        }

    def lugar_h3(self, nivel: str, cell_id: str) -> dict[str, Any] | None:
        spec = NIVEIS[nivel]
        with self._lock:
            frame = self.con.execute(
                f"SELECT * FROM {spec['tabela']} WHERE cell_id = ?",
                [cell_id],
            ).fetchdf()
        if frame.empty:
            return None
        row = frame.iloc[0]
        sigla = None if pd.isna(row.get("sigla_uf")) else str(row["sigla_uf"])
        cod = row.get("cod_municipio_dominante")
        cod_s = None if cod is None or pd.isna(cod) else str(cod).zfill(7)
        cidade = None
        if cod_s and cod_s in self.mun.index:
            cidade = str(self.mun.at[cod_s, "nome_municipio"])
        temas: dict[str, list[dict[str, Any]]] = {}
        for meta in self.catalogo:
            if meta.ocultar or meta.tabela != spec["tabela"] or meta.indicador not in frame.columns:
                continue
            if meta.indicador in ESTRUTURAIS or meta.indicador.startswith("cell_id"):
                continue
            campo = self._campo(
                meta,
                row[meta.indicador],
                percentil_uf=None,
                percentil_br=None,
                comparacao=None,
            )
            temas.setdefault(meta.tema or "Outros", []).append(campo)
        bairro = None if pd.isna(row.get("nome_bairro_dominante")) else str(row["nome_bairro_dominante"])
        nome = bairro or cell_id
        if cidade and sigla:
            nome = f"{nome} · {cidade}-{sigla}"
        return {
            "nivel": nivel,
            "id": cell_id,
            "nome": redigir_texto(nome),
            "sigla_uf": sigla,
            "cod_municipio": cod_s,
            "nome_municipio": None if cidade is None else redigir_texto(cidade),
            "regiao": None,
            "lat": _num(row.get("lat")),
            "lon": _num(row.get("lon")),
            "resumo": [],
            "temas": [{"tema": t, "indicadores": itens} for t, itens in sorted(temas.items())],
            "insights": [],
            "avisos": [
                "Célula sem linha no datapack significa ausência de domicílio, empresa, POI ou edificação — não zero.",
                "Indicadores com sufixo _est ou selo estimado vêm da dasimetria setor → célula pelos domicílios CNEFE 2022.",
            ],
        }


def abrir_store() -> Store:
    data_dir = Path(os.environ.get("DATA_DIR", "/data")).resolve()
    token = os.environ.get("DATAPACK_GITHUB_TOKEN", "").strip()
    tag = os.environ.get("DATAPACK_TAG", VERSAO).strip() or VERSAO
    repo = os.environ.get("DATAPACK_REPO", "Cordeiro71/br-dados-site").strip()
    garantir_territorio(data_dir, token=token, tag=tag, repo=repo)
    return Store(data_dir)


def envelope(data: Any, *, indicadores: dict[str, Any] | None = None, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    meta: dict[str, Any] = {"release": RELEASE, "versao_datapack": os.environ.get("DATAPACK_TAG", VERSAO)}
    if indicadores:
        meta["indicadores"] = indicadores
    if extra:
        meta.update(extra)
    return {"data": data, "meta": meta}
