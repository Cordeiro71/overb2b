def test_estabelecimentos_pagina_mei_e_oculta_sede(client):
    resp = client.get("/v1/estabelecimentos", params={"municipio": "3550308", "secao": "C"})
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["data_ref"] == "2026-11"
    assert data["total"] == 1
    assert data["itens"][0]["nome_exibicao"] == "Padaria Central"
    assert data["itens"][0]["razao_social"] == "Padaria Central LTDA"
    assert "cpf" not in resp.text.lower()
    mei = client.get("/v1/estabelecimentos", params={"h3_r8": "88a8100c1fffff", "mei": True, "incluir_sede": True})
    assert mei.status_code == 200
    item = mei.json()["data"]["itens"][0]
    assert item["nome_exibicao"].startswith("MEI ·")
    assert item["razao_social"] is None
    pontos = client.get("/v1/estabelecimentos/pontos", params={"municipio": "3550308"})
    assert pontos.status_code == 200
    dados = pontos.json()["data"]
    assert {p["metodo_geo"] for p in dados["itens"]} == {"endereco_cnefe"}
    assert dados["total"] == 1 and dados["itens"][0]["cnpj"] == "04252011000110"
    assert dados["itens"][0]["desc_cnae_principal"] == "Fabricação de produtos de padaria"
    fora = client.get("/v1/estabelecimentos/pontos", params={"municipio": "3550308", "min_lon": -46.5, "min_lat": -24, "max_lon": -46, "max_lat": -23})
    assert fora.json()["data"] == {"total": 0, "limite": 5000, "itens": []}, "o retângulo corta o que está fora da tela"
    dentro = client.get("/v1/estabelecimentos/pontos", params={"municipio": "3550308", "min_lon": -47, "min_lat": -24, "max_lon": -46, "max_lat": -23})
    assert dentro.json()["data"]["total"] == 1
    assert client.get("/v1/estabelecimentos/pontos", params={"municipio": "3550308", "min_lon": -47}).status_code == 400
    csv_resp = client.get("/v1/estabelecimentos.csv", params={"municipio": "3550308", "incluir_sede": True})
    assert csv_resp.status_code == 200
    assert "Padaria Central" in csv_resp.text
    assert client.get("/v1/estabelecimentos").status_code == 400


def test_estabelecimento_sem_coordenada_nao_derruba_a_lista(client):
    resp = client.get("/v1/estabelecimentos", params={"municipio": "3550308", "secao": "S"})
    assert resp.status_code == 200
    item = resp.json()["data"]["itens"][0]
    assert item["nome_exibicao"] == "Salão Aurora"
    assert item["lat"] is None and item["lon"] is None and item["erro_estimado_m"] is None
    csv_resp = client.get("/v1/estabelecimentos.csv", params={"municipio": "3550308", "secao": "S"})
    assert csv_resp.status_code == 200
    assert "nan" not in csv_resp.text.lower().split("aurora")[-1]
    # sem coordenada não vira ponto no mapa
    pontos = client.get("/v1/estabelecimentos/pontos", params={"municipio": "3550308", "secao": "S"})
    assert pontos.json()["data"]["itens"] == [] and pontos.json()["data"]["total"] == 0


def test_empresas_resumo_por_setor_busca_por_nome_e_endereco(client):
    base = {"municipio": "3550308", "incluir_sede": True}
    resumo = client.get("/v1/estabelecimentos/resumo", params=base).json()["data"]
    assert resumo["total"] == 3 and resumo["mei"] == 1
    assert resumo["desde"] == "2025-12-01", "12 meses terminando na competência 2026-11"
    assert resumo["abertas_12m"] == 0
    assert resumo["nivel_grupos"] == "secao"
    assert {g["codigo"]: g["total"] for g in resumo["grupos"]} == {"C": 1, "G": 1, "S": 1}
    assert all(g["descricao"] for g in resumo["grupos"])
    por_divisao = client.get("/v1/estabelecimentos/resumo", params={**base, "secao": "C"}).json()["data"]
    assert por_divisao["nivel_grupos"] == "divisao" and por_divisao["grupos"][0]["codigo"] == "10"
    por_cnae = client.get("/v1/estabelecimentos/resumo", params={**base, "divisao": "10"}).json()["data"]
    assert por_cnae["grupos"][0] == {"nivel": "cnae", "codigo": "1091101", "descricao": "Fabricação de produtos de padaria", "total": 1, "abertas_12m": 0, "mei": 0}

    achou = client.get("/v1/estabelecimentos", params={**base, "q": "salao"}).json()["data"]
    assert [item["nome_exibicao"] for item in achou["itens"]] == ["Salão Aurora"], "busca sem acento"
    assert client.get("/v1/estabelecimentos", params={**base, "q": "100%"}).json()["data"]["total"] == 0, "% é texto, não curinga"
    assert client.get("/v1/estabelecimentos", params={**base, "q": "x"}).status_code == 400
    assert client.get("/v1/estabelecimentos", params={**base, "abertura_de": "ontem"}).status_code == 400

    recentes = client.get("/v1/estabelecimentos", params={**base, "ordem": "recentes"}).json()["data"]["itens"]
    assert [item["data_inicio_atividade"][:4] for item in recentes] == ["2024", "2023", "2022"]
    empresa = next(item for item in recentes if item["cnpj"] == "04252011000110")
    assert (empresa["logradouro"], empresa["numero"], empresa["bairro"], empresa["cep"]) == ("Rua das Flores", "100", "Centro", "01001000")
    mei = next(item for item in recentes if item["flag_mei_ei"])
    assert mei["logradouro"] is None and mei["numero"] is None, "endereço de MEI costuma ser a casa da pessoa: só bairro e CEP"
    assert mei["bairro"] == "Centro"


def test_cidade_e_selecao_autoritativa(client):
    for term in ("sao paulo", "São Paulo/SP", "3550308"):
        cities = client.get("/v1/busca", params={"q": term}).json()["data"]
        assert cities[0]["id"] == "3550308"
    body = {"municipio": "3550308", "cnpjs": ["04252011000110"]}
    result = client.post("/v1/selecao", json=body).json()["data"]
    assert result["total"] == 1
    assert result["itens"][0]["nome_exibicao"] == "Padaria Central"
    body["municipio"] = "3304557"
    assert client.post("/v1/selecao", json=body).json()["data"]["itens"] == []
    body["cnpjs"] = ["invalido"]
    assert client.post("/v1/selecao", json=body).status_code == 400
    body["cnpjs"] = ["04252011000110"] * 101
    assert client.post("/v1/selecao", json=body).status_code == 422


def test_dados_invalidos_e_csv(client):
    from app.empresas import csv_cell

    assert csv_cell(" =1+2") == "' =1+2"
    assert csv_cell("Empresa") == "Empresa"
    params = {"municipio": "3550308", "abertura_de": "2026-02-30"}
    assert client.get("/v1/estabelecimentos", params=params).status_code == 400
    params.update(abertura_de="2026-02-28", abertura_ate="2025-08-01")
    assert client.get("/v1/estabelecimentos/resumo", params=params).status_code == 400


def test_volume_incompleto_e_hash(tmp_path):
    import pytest
    from app.datapack import garantir_datapack
    from conftest import construir

    def load():
        garantir_datapack(tmp_path, token="", tag="datapack-v1", repo="local")

    with pytest.raises(RuntimeError, match="incompleto"):
        load()
    construir(tmp_path)
    load()
    (tmp_path / "estabelecimentos.parquet").write_bytes(b"invalid")
    with pytest.raises(RuntimeError, match="SHA-256"):
        load()


def test_densidade_geolocalizada_por_setor(client):
    import h3

    params = {"municipio": "3550308", "resolucao": 7, "secao": "C"}
    data = client.get("/v1/densidade", params=params).json()["data"]
    assert data["contagens"] == [1]
    assert data["valores"] == [1 / h3.cell_area(data["ids"][0], unit="km^2")]
    params["secao"] = "S"
    assert client.get("/v1/densidade", params=params).json()["data"]["contagens"] == []
    params["resolucao"] = 9
    assert client.get("/v1/densidade", params=params).status_code == 422
    assert client.get("/health").json()["territory"] is False
