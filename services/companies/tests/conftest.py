"""Datapack minúsculo, no mesmo desenho do schema, para a API subir sem a release."""

from __future__ import annotations

import hashlib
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


def construir(dest: Path) -> None:
    _parquet(pd.DataFrame([{"cod_municipio_ibge":"3550308","nome_municipio":"São Paulo","sigla_uf":"SP","lat":-23.55,"lon":-46.63}]),dest / "perfil_municipio.parquet")
    _parquet(
        pd.DataFrame(
            [
                {
                    "cnpj": "04252011000110",
                    "nome_fantasia": "Padaria Central",
                    "razao_social": "Padaria Central LTDA",
                    "cod_cnae_principal": "1091101",
                    "desc_cnae_principal": "Fabricação de produtos de padaria",
                    "secao_cnae": "C",
                    "divisao_cnae": "10",
                    "porte": "Microempresa ou não informado",
                    "flag_mei_ei": False,
                    "data_inicio_atividade": "2024-03-01",
                    "cod_municipio_ibge": "3550308",
                    "sigla_uf": "SP",
                    "logradouro": "Rua das Flores",
                    "numero": "100",
                    "bairro": "Centro",
                    "cep": "01001000",
                    "lat": -23.5501,
                    "lon": -46.6331,
                    "metodo_geo": "endereco_cnefe",
                    "erro_estimado_m": 30.0,
                    "h3_r7": "87a8100c1ffffff",
                    "h3_r8": "88a8100c1fffff",
                    "data_ref": "2026-11",
                },
                {
                    "cnpj": "12345678000270",
                    "nome_fantasia": None,
                    "razao_social": None,
                    "cod_cnae_principal": "4721102",
                    "desc_cnae_principal": "Padaria e confeitaria",
                    "secao_cnae": "G",
                    "divisao_cnae": "47",
                    "porte": "MEI",
                    "flag_mei_ei": True,
                    "data_inicio_atividade": "2023-01-15",
                    "cod_municipio_ibge": "3550308",
                    "sigla_uf": "SP",
                    "logradouro": "Rua das Flores",
                    "numero": "100",
                    "bairro": "Centro",
                    "cep": "01001000",
                    "lat": -23.55,
                    "lon": -46.63,
                    "metodo_geo": "sede_municipio",
                    "erro_estimado_m": 5000.0,
                    "h3_r7": "87a8100c1ffffff",
                    "h3_r8": "88a8100c1fffff",
                    "data_ref": "2026-11",
                },
                {
                    # sem coordenada nem erro estimado: é o caso real que derrubava a lista (NULL virava NaN no JSON)
                    "cnpj": "12345678000351",
                    "nome_fantasia": "Salão Aurora",
                    "razao_social": "Aurora Beleza LTDA",
                    "cod_cnae_principal": "9602501",
                    "desc_cnae_principal": "Cabeleireiros, manicure e pedicure",
                    "secao_cnae": "S",
                    "divisao_cnae": "96",
                    "porte": "Demais",
                    "flag_mei_ei": False,
                    "data_inicio_atividade": "2022-06-10",
                    "cod_municipio_ibge": "3550308",
                    "sigla_uf": "SP",
                    "logradouro": "Rua das Flores",
                    "numero": "100",
                    "bairro": "Centro",
                    "cep": "01001000",
                    "lat": None,
                    "lon": None,
                    "metodo_geo": "cep8_centroide",
                    "erro_estimado_m": None,
                    "h3_r7": "87a8100c1ffffff",
                    "h3_r8": "88a8100c1fffff",
                    "data_ref": "2026-11",
                },
            ]
        ).assign(data_inicio_atividade=lambda d: pd.to_datetime(d["data_inicio_atividade"]).dt.date),  # DATE, como no arquivo real
        dest / "estabelecimentos.parquet",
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
    for manifest, names in [("datapack.sha256",["perfil_municipio.parquet"]),("SHA256SUMS",["estabelecimentos.parquet","setor_h3r7.parquet"])]:
        (dest / manifest).write_text("".join(f"{_sha(dest / n)}  {n}\n" for n in names))


@pytest.fixture(scope="module")
def client(tmp_path_factory: pytest.TempPathFactory):
    dest = tmp_path_factory.mktemp("datapack")
    construir(dest)
    os.environ["DATA_DIR"] = str(dest)
    os.environ["DATAPACK_GITHUB_TOKEN"] = ""
    os.environ["DATAPACK_TAG"] = "datapack-v1"
    from app.main import app

    with TestClient(app) as test_client:
        yield test_client
