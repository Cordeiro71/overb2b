"""Datapack minúsculo, no mesmo desenho do schema, para a API subir sem a release."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import duckdb
import pandas as pd
import pytest
from fastapi.testclient import TestClient


def _sha(path: Path) -> str:
    digest = hashlib.sha256()
    digest.update(path.read_bytes())
    return digest.hexdigest()


def _parquet(df: pd.DataFrame, path: Path) -> None:
    con = duckdb.connect()
    con.register("t", df)
    con.execute(f"COPY t TO '{path.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    con.close()


def _catalogo_linha(**kwargs):
    base = {
        "tabela": "perfil_municipio",
        "indicador": "pop_censo2022",
        "tema": "Demografia e Censo 2022",
        "tipo_dado": "DOUBLE",
        "unidade": "contagem",
        "fonte": "IBGE Censo 2022",
        "url": "https://www.ibge.gov.br/",
        "ano_ref": "2022",
        "medido_ou_estimado": "medido",
        "granularidade_origem": "município",
        "metodo_vinculacao": "código IBGE",
        "agregacao_uf": "soma dos municípios",
        "data_download": "2026-11-20",
        "nome": None,
        "nome_com_unidade": None,
        "descricao": None,
        "n_linhas": 4,
        "n_nao_nulos": 3,
        "valor_min": 1000,
        "valor_max": 10000000,
    }
    base.update(kwargs)
    return base


def construir(dest: Path) -> None:
    mun = pd.DataFrame(
        [
            {
                "cod_municipio_ibge": "3550308",
                "nome_municipio": "São Paulo",
                "sigla_uf": "SP",
                "regiao": "Sudeste",
                "lat": -23.55,
                "lon": -46.63,
                "pop_censo2022": 11_000_000.0,
                "pop_estimada_2025": 11_200_000.0,
                "area_km2": 1_500.0,
                "pib_2023": 1_000_000_000_000.0,
                "massa_renda_mensal_rs": 20_000_000_000.0,
                "indice_poder_consumo": 80.0,
                "estab_ativos": 2_000_000.0,
                "aberturas_12m": 100_000.0,
                "renda_media_responsavel": 4_000.0,
                "domicilios_part_ocupados": 4_000_000.0,
                "share_pop_urbana": 0.99,
                "cresc_emprego_12m": 0.02,
                "ans_cobertura_plano_medico_pct": 40.0,
                "densidade_hab_km2": 7333.0,
                "nota_teste": "liga 123.456.789-09",
                "votos_2022": 10.0,
                "legado_2019": 1.0,
            },
            {
                "cod_municipio_ibge": "3509502",
                "nome_municipio": "Campinas",
                "sigla_uf": "SP",
                "regiao": "Sudeste",
                "lat": -22.90,
                "lon": -47.06,
                "pop_censo2022": 1_200_000.0,
                "pop_estimada_2025": 1_250_000.0,
                "area_km2": 795.0,
                "pib_2023": 80_000_000_000.0,
                "massa_renda_mensal_rs": 2_000_000_000.0,
                "indice_poder_consumo": 60.0,
                "estab_ativos": 150_000.0,
                "aberturas_12m": 8_000.0,
                "renda_media_responsavel": 3_200.0,
                "domicilios_part_ocupados": 400_000.0,
                "share_pop_urbana": 0.97,
                "cresc_emprego_12m": 0.05,
                "ans_cobertura_plano_medico_pct": 35.0,
                "densidade_hab_km2": 1509.0,
                "nota_teste": "ok",
                "votos_2022": 2.0,
                "legado_2019": 1.0,
            },
            {
                "cod_municipio_ibge": "3304557",
                "nome_municipio": "Rio de Janeiro",
                "sigla_uf": "RJ",
                "regiao": "Sudeste",
                "lat": -22.91,
                "lon": -43.17,
                "pop_censo2022": 6_200_000.0,
                "pop_estimada_2025": 6_300_000.0,
                "area_km2": 1_200.0,
                "pib_2023": 400_000_000_000.0,
                "massa_renda_mensal_rs": 10_000_000_000.0,
                "indice_poder_consumo": 70.0,
                "estab_ativos": 800_000.0,
                "aberturas_12m": 40_000.0,
                "renda_media_responsavel": 3_500.0,
                "domicilios_part_ocupados": 2_200_000.0,
                "share_pop_urbana": 1.0,
                "cresc_emprego_12m": 0.01,
                "ans_cobertura_plano_medico_pct": 38.0,
                "densidade_hab_km2": 5166.0,
                "nota_teste": "ok",
                "votos_2022": 3.0,
                "legado_2019": 1.0,
            },
            {
                "cod_municipio_ibge": "5101837",
                "nome_municipio": "Boa Esperança do Norte",
                "sigla_uf": "MT",
                "regiao": "Centro-Oeste",
                "lat": -13.5,
                "lon": -55.2,
                "pop_censo2022": None,
                "pop_estimada_2025": 5_000.0,
                "area_km2": 2_000.0,
                "pib_2023": None,
                "massa_renda_mensal_rs": None,
                "indice_poder_consumo": None,
                "estab_ativos": 200.0,
                "aberturas_12m": 10.0,
                "renda_media_responsavel": None,
                "domicilios_part_ocupados": None,
                "share_pop_urbana": None,
                "cresc_emprego_12m": None,
                "ans_cobertura_plano_medico_pct": 5.0,
                "densidade_hab_km2": None,
                "nota_teste": "ok",
                "votos_2022": None,
                "legado_2019": None,
            },
        ]
    )
    uf = pd.DataFrame(
        [
            {
                "cod_uf": "35",
                "sigla_uf": "SP",
                "regiao": "Sudeste",
                "n_municipios": 2,
                "lat": -22.5,
                "lon": -48.0,
                "pop_censo2022": 12_200_000.0,
                "area_km2": 2_295.0,
                "pib_2023": 1_080_000_000_000.0,
                "massa_renda_mensal_rs": 22_000_000_000.0,
                "indice_poder_consumo": 78.0,
                "estab_ativos": 2_150_000.0,
                "aberturas_12m": 108_000.0,
                "renda_media_responsavel": 3_900.0,
                "domicilios_part_ocupados": 4_400_000.0,
                "share_pop_urbana": 0.988,
                "cresc_emprego_12m": 0.023,
                "ans_cobertura_plano_medico_pct": 39.5,
                "densidade_hab_km2": 5315.0,
            },
            {
                "cod_uf": "33",
                "sigla_uf": "RJ",
                "regiao": "Sudeste",
                "n_municipios": 1,
                "lat": -22.2,
                "lon": -42.5,
                "pop_censo2022": 6_200_000.0,
                "area_km2": 1_200.0,
                "pib_2023": 400_000_000_000.0,
                "massa_renda_mensal_rs": 10_000_000_000.0,
                "indice_poder_consumo": 70.0,
                "estab_ativos": 800_000.0,
                "aberturas_12m": 40_000.0,
                "renda_media_responsavel": 3_500.0,
                "domicilios_part_ocupados": 2_200_000.0,
                "share_pop_urbana": 1.0,
                "cresc_emprego_12m": 0.01,
                "ans_cobertura_plano_medico_pct": 38.0,
                "densidade_hab_km2": 5166.0,
            },
            {
                "cod_uf": "51",
                "sigla_uf": "MT",
                "regiao": "Centro-Oeste",
                "n_municipios": 1,
                "lat": -13.0,
                "lon": -56.0,
                "pop_censo2022": 5_000.0,
                "area_km2": 2_000.0,
                "pib_2023": None,
                "massa_renda_mensal_rs": None,
                "indice_poder_consumo": None,
                "estab_ativos": 200.0,
                "aberturas_12m": 10.0,
                "renda_media_responsavel": None,
                "domicilios_part_ocupados": None,
                "share_pop_urbana": None,
                "cresc_emprego_12m": None,
                "ans_cobertura_plano_medico_pct": 5.0,
                "densidade_hab_km2": None,
            },
        ]
    )
    h3 = pd.DataFrame(
        [
            {
                "cell_id": "87a8100c1ffffff",
                "sigla_uf": "SP",
                "cod_municipio_dominante": "3550308",
                "nome_bairro_dominante": "Sé",
                "lat": -23.55,
                "lon": -46.63,
                "pop_est": 8_000.0,
                "area_km2": 5.1,
                "massa_renda_mensal_est": 12_000_000.0,
                "indice_poder_consumo": 75.0,
                "empresas_ativas": 400.0,
                "est_share_carro": 0.42,
            },
            {
                "cell_id": "87a8100c3ffffff",
                "sigla_uf": "SP",
                "cod_municipio_dominante": "3550308",
                "nome_bairro_dominante": "Liberdade",
                "lat": -23.56,
                "lon": -46.64,
                "pop_est": 3_000.0,
                "area_km2": 5.0,
                "massa_renda_mensal_est": 4_000_000.0,
                "indice_poder_consumo": 55.0,
                "empresas_ativas": 80.0,
                "est_share_carro": 0.2,
            },
        ]
    )
    linhas = [
        _catalogo_linha(nome_com_unidade="População do catálogo (habitantes)"),
        _catalogo_linha(indicador="teste_rotulo_v2", nome_com_unidade="Teste do catálogo (unidades)", descricao="Descrição vinda do catálogo v2."),
        _catalogo_linha(indicador="pop_estimada_2025", ano_ref="2025", fonte="IBGE estimativa", valor_min=5000, valor_max=11200000),
        _catalogo_linha(indicador="area_km2", unidade="km²", tema="Identificação e geografia", medido_ou_estimado="identificador", agregacao_uf="soma dos municípios", valor_min=795, valor_max=2000),
        _catalogo_linha(indicador="pib_2023", unidade="R$", tema="Economia e setor público", ano_ref="2023", fonte="IBGE PIB", agregacao_uf="soma dos municípios", valor_min=8e10, valor_max=1e12),
        _catalogo_linha(indicador="massa_renda_mensal_rs", unidade="R$", tema="Renda, consumo e finanças", agregacao_uf="soma dos municípios", valor_min=2e9, valor_max=2e10),
        _catalogo_linha(indicador="indice_poder_consumo", unidade="índice (adimensional)", tema="Renda, consumo e finanças", medido_ou_estimado="estimado", ano_ref="bens 2023; renda e amostra 2022", agregacao_uf="média dos municípios ponderada por pop_censo2022 (aproximação)", valor_min=60, valor_max=80),
        _catalogo_linha(indicador="estab_ativos", tema="Empresas e comércio", ano_ref="2026-11", fonte="Receita Federal", agregacao_uf="soma dos municípios", valor_min=200, valor_max=2000000),
        _catalogo_linha(indicador="aberturas_12m", tema="Empresas e comércio", ano_ref="2026-11", fonte="Receita Federal", agregacao_uf="soma dos municípios", valor_min=10, valor_max=100000),
        _catalogo_linha(indicador="renda_media_responsavel", unidade="R$", tema="Renda, consumo e finanças", agregacao_uf="média dos municípios ponderada por pop_censo2022 (aproximação)", valor_min=3200, valor_max=4000),
        _catalogo_linha(indicador="domicilios_part_ocupados", agregacao_uf="soma dos municípios", valor_min=400000, valor_max=4000000),
        _catalogo_linha(indicador="share_pop_urbana", unidade="fração (0–1)", agregacao_uf="média dos municípios ponderada por pop_censo2022 (aproximação)", valor_min=0.97, valor_max=1),
        _catalogo_linha(indicador="cresc_emprego_12m", unidade="%", tema="Trabalho e emprego", fonte="CAGED/MTE", ano_ref="2026-09", agregacao_uf="média dos municípios ponderada por pop_censo2022 (aproximação)", valor_min=-1, valor_max=27),
        _catalogo_linha(indicador="ans_cobertura_plano_medico_pct", unidade="%", tema="Saúde", fonte="ANS", ano_ref="2026-09", agregacao_uf="média dos municípios ponderada por pop_censo2022 (aproximação)", valor_min=5, valor_max=40),
        _catalogo_linha(indicador="densidade_hab_km2", unidade="km²", agregacao_uf="recalculado: soma pop_censo2022 / soma area_km2", valor_min=1500, valor_max=7333),
        _catalogo_linha(indicador="nota_teste", tipo_dado="VARCHAR", unidade="texto", tema="Metadado / referência temporal", medido_ou_estimado="metadado", agregacao_uf=None, valor_min=None, valor_max=None),
        _catalogo_linha(indicador="votos_2022", fonte="TSE", ano_ref="2022", tema="Política", medido_ou_estimado="medido"),
        _catalogo_linha(indicador="legado_2019", ano_ref="2019", fonte="IBGE", medido_ou_estimado="medido"),
    ]
    # Mesmas colunas numéricas na UF, para a ficha comparar.
    for linha in list(linhas):
        if linha["indicador"] in {"nota_teste", "votos_2022", "legado_2019", "pop_estimada_2025"}:
            continue
        copia = dict(linha)
        copia["tabela"] = "perfil_uf"
        if linha["indicador"] == "cresc_emprego_12m":
            copia["valor_min"] = -0.01
            copia["valor_max"] = 0.05
        linhas.append(copia)
    linhas.extend(
        [
            _catalogo_linha(tabela="perfil_grade_h3r7", indicador="pop_est", medido_ou_estimado="estimado (dasimetria: setor→célula por domicílios CNEFE 2022)", agregacao_uf=None, valor_min=3000, valor_max=8000),
            _catalogo_linha(tabela="perfil_grade_h3r7", indicador="area_km2", unidade="km²", tema="Identificação e geografia", medido_ou_estimado="identificador", agregacao_uf=None, valor_min=5, valor_max=5.1),
            _catalogo_linha(tabela="perfil_grade_h3r7", indicador="massa_renda_mensal_est", unidade="R$", tema="Renda, consumo e finanças", medido_ou_estimado="estimado (dasimetria: setor→célula por domicílios CNEFE 2022)", agregacao_uf=None, valor_min=4e6, valor_max=12e6),
            _catalogo_linha(tabela="perfil_grade_h3r7", indicador="indice_poder_consumo", unidade="índice (adimensional)", tema="Renda, consumo e finanças", medido_ou_estimado="estimado", agregacao_uf=None, valor_min=55, valor_max=75),
            _catalogo_linha(tabela="perfil_grade_h3r7", indicador="empresas_ativas", tema="Empresas e comércio", ano_ref="2026-11", fonte="Receita Federal", agregacao_uf=None, valor_min=80, valor_max=400),
            _catalogo_linha(tabela="perfil_grade_h3r7", indicador="est_share_carro", unidade="fração (0–1)", tema="Renda, consumo e finanças", medido_ou_estimado="estimado", agregacao_uf=None, valor_min=0.2, valor_max=0.42),
            _catalogo_linha(tabela="perfil_grade_h3r8", indicador="pop_est", medido_ou_estimado="estimado (dasimetria: setor→célula por domicílios CNEFE 2022)", agregacao_uf=None, valor_min=3000, valor_max=8000),
            _catalogo_linha(tabela="perfil_grade_h3r8", indicador="empresas_ativas", tema="Empresas e comércio", ano_ref="2026-11", fonte="Receita Federal", agregacao_uf=None, valor_min=80, valor_max=400),
        ]
    )
    cat = pd.DataFrame(linhas)
    _parquet(mun, dest / "perfil_municipio.parquet")
    _parquet(uf, dest / "perfil_uf.parquet")
    _parquet(h3, dest / "perfil_grade_h3r7.parquet")
    _parquet(h3, dest / "perfil_grade_h3r8.parquet")
    _parquet(cat, dest / "indicador_catalogo.parquet")
    geo_uf = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"cod_uf": "35", "sigla_uf": "SP", "lat_ponto_interno": -22.5, "lon_ponto_interno": -48.0},
                "geometry": {"type": "Polygon", "coordinates": [[[-50, -25], [-44, -25], [-44, -20], [-50, -20], [-50, -25]]]},
            }
        ],
    }
    geo_mun = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "cod_municipio_ibge": "3550308",
                    "nome_municipio": "São Paulo",
                    "sigla_uf": "SP",
                    "lat_ponto_interno": -23.55,
                    "lon_ponto_interno": -46.63,
                },
                "geometry": {"type": "Polygon", "coordinates": [[[-46.8, -23.7], [-46.4, -23.7], [-46.4, -23.4], [-46.8, -23.4], [-46.8, -23.7]]]},
            }
        ],
    }
    (dest / "malha_uf_2025.geojson").write_text(json.dumps(geo_uf), encoding="utf-8")
    (dest / "malha_municipios_2025.geojson").write_text(json.dumps(geo_mun), encoding="utf-8")
    _parquet(
        pd.DataFrame(
            [
                {"cod_municipio_ibge": "3550308", "indicador_id": "pib_per_capita", "ano": 2022, "valor": 800.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False},
                {"cod_municipio_ibge": "3509502", "indicador_id": "pib_per_capita", "ano": 2022, "valor": 70.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False},
                {"cod_municipio_ibge": "3550308", "indicador_id": "pib", "ano": 2022, "valor": 800.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False},
                {"cod_municipio_ibge": "3550308", "indicador_id": "pib", "ano": 2023, "valor": 1000.0, "fonte": "IBGE", "data_ref": "dez/2023", "periodo_parcial": False},
                {"cod_municipio_ibge": "3509502", "indicador_id": "pib", "ano": 2022, "valor": 70.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False},
                {"cod_municipio_ibge": "3509502", "indicador_id": "pib", "ano": 2023, "valor": 80.0, "fonte": "IBGE", "data_ref": "dez/2023", "periodo_parcial": False},
            ]
        ),
        dest / "serie_municipio.parquet",
    )
    _parquet(
        pd.DataFrame(
            [
                {"cod_uf": "35", "sigla_uf": "SP", "indicador_id": "pib_per_capita", "ano": 2022, "valor": 900.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False, "metodo": "média dos municípios ponderada por população (Censo 2022)", "n_municipios": 2},
                {"cod_uf": "35", "sigla_uf": "SP", "indicador_id": "pib", "ano": 2022, "valor": 900.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False, "metodo": "soma dos municípios", "n_municipios": 2},
                {"cod_uf": "35", "sigla_uf": "SP", "indicador_id": "pib", "ano": 2023, "valor": 1100.0, "fonte": "IBGE", "data_ref": "dez/2023", "periodo_parcial": False, "metodo": "soma dos municípios", "n_municipios": 2},
                {"cod_uf": "33", "sigla_uf": "RJ", "indicador_id": "pib", "ano": 2022, "valor": 400.0, "fonte": "IBGE", "data_ref": "dez/2022", "periodo_parcial": False, "metodo": "soma dos municípios", "n_municipios": 1},
                {"cod_uf": "33", "sigla_uf": "RJ", "indicador_id": "pib", "ano": 2023, "valor": 420.0, "fonte": "IBGE", "data_ref": "jan–set/2023", "periodo_parcial": True, "metodo": "soma dos municípios", "n_municipios": 1},
            ]
        ),
        dest / "serie_uf.parquet",
    )
    _parquet(
        pd.DataFrame(
            [
                {"cell_id": "87a8100c1ffffff", "nivel": "secao", "codigo": "G", "descricao": "Comércio", "n_ativos": 12, "n_ativos_mei": 4, "n_ativos_geo_endereco": 9, "aberturas_2024": 3, "baixas_2024": 1, "data_ref": "2026-11"},
                {"cell_id": "87a8100c1ffffff", "nivel": "total", "codigo": "TOTAL", "descricao": "Todos os setores", "n_ativos": 40, "n_ativos_mei": 10, "n_ativos_geo_endereco": 30, "aberturas_2024": 5, "baixas_2024": 2, "data_ref": "2026-11"},
            ]
        ),
        dest / "setor_h3r7.parquet",
    )
    _parquet(
        pd.DataFrame(
            [
                {"cell_id": "88a8100c1fffff", "cell_id_r7": "87a8100c1ffffff", "nivel": "secao", "codigo": "G", "descricao": "Comércio", "n_ativos": 5, "n_ativos_mei": 1, "n_ativos_geo_endereco": 4, "aberturas_2024": 1, "baixas_2024": 0, "data_ref": "2026-11"},
            ]
        ),
        dest / "setor_h3r8.parquet",
    )
    (dest / "DATAPACK_V2.md").write_text("# v2 de teste\n", encoding="utf-8")
    origem_rotulos = Path(__file__).parent / "rotulos_fixture.csv"
    (dest / "rotulos_curados.csv").write_bytes(origem_rotulos.read_bytes())
    (dest / "rotulos_curados.manifest").write_text(
        f"{_sha(dest / 'rotulos_curados.csv')} {(dest / 'rotulos_curados.csv').stat().st_size}\n",
        encoding="utf-8",
    )
    nomes = [
        "indicador_catalogo.parquet",
        "perfil_uf.parquet",
        "perfil_municipio.parquet",
        "perfil_grade_h3r7.parquet",
        "perfil_grade_h3r8.parquet",
        "malha_uf_2025.geojson",
        "malha_municipios_2025.geojson",
    ]
    linhas_sha = [f"{_sha(dest / nome)}  {nome}" for nome in nomes]
    (dest / "datapack.sha256").write_text("\n".join(linhas_sha) + "\n", encoding="utf-8")
    v2 = [
        "serie_municipio.parquet",
        "serie_uf.parquet",
        "setor_h3r7.parquet",
        "setor_h3r8.parquet",
        "indicador_catalogo.parquet",
        "DATAPACK_V2.md",
    ]
    (dest / "SHA256SUMS").write_text("\n".join(f"{_sha(dest / nome)}  {nome}" for nome in v2) + "\n", encoding="utf-8")


@pytest.fixture(scope="module")
def client(tmp_path_factory: pytest.TempPathFactory):
    dest = tmp_path_factory.mktemp("datapack")
    construir(dest)
    os.environ["DATA_DIR"] = str(dest)
    os.environ["DATAPACK_GITHUB_TOKEN"] = ""
    os.environ["DATAPACK_TAG"] = "datapack-v1"
    os.environ["CORS_ORIGINS"] = "http://web:3000"
    from app.territory.main import app

    with TestClient(app) as test_client:
        yield test_client
