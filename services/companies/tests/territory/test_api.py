import json
def test_health(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    corpo = resp.json()
    assert corpo["status"] == "ok"
    assert corpo["release"] == "2026-11-20"


def test_catalogo_esconde_politica_e_ano_antigo(client):
    resp = client.get("/v1/meta/indicadores", params={"nivel": "municipio"})
    assert resp.status_code == 200
    nomes = {item["indicador"] for item in resp.json()["data"]}
    assert "votos_2022" not in nomes
    assert "legado_2019" not in nomes
    assert "pib_2023" in nomes
    pib = next(item for item in resp.json()["data"] if item["indicador"] == "pib_2023")
    assert pib["fonte"]
    assert pib["ano_ref"] == "2023"
    assert pib["selo"] == "medido"
    assert "per_capita" in pib["normalizacoes"]
    share = next(item for item in resp.json()["data"] if item["indicador"] == "share_pop_urbana")
    assert share["unidade"] == "%"
    assert share["fator"] == 100
    assert share["nota_unidade"]
    dens = next(item for item in resp.json()["data"] if item["indicador"] == "densidade_hab_km2")
    assert dens["unidade"] == "habitantes por km²"


def test_valores_separam_numero_da_geometria_e_corrigem_fracao(client):
    resp = client.get(
        "/v1/valores",
        params={"nivel": "municipio", "indicador": "share_pop_urbana"},
    )
    assert resp.status_code == 200
    corpo = resp.json()
    assert "ids" in corpo["data"] and "valores" in corpo["data"]
    assert "geometry" not in resp.text
    idx = corpo["data"]["ids"].index("3550308")
    assert corpo["data"]["valores"][idx] == 99
    meta = corpo["meta"]["indicadores"]["share_pop_urbana"]
    assert meta["fonte"]
    assert meta["ano_ref"]
    assert corpo["meta"]["release"] == "2026-11-20"


def test_valores_arrow(client):
    resp = client.get(
        "/v1/valores",
        params={"nivel": "uf", "indicador": "pop_censo2022", "formato": "arrow"},
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/vnd.apache.arrow.file")
    assert resp.content[:6] == b"ARROW1"


def test_ranking_filtros_e_csv(client):
    resp = client.get(
        "/v1/ranking",
        params={
            "nivel": "municipio",
            "indicador": "pib_2023",
            "normalizar": "per_capita",
            "uf": "SP",
            "pop_min": 10000,
        },
    )
    assert resp.status_code == 200
    linhas = resp.json()["data"]
    assert linhas
    assert all(item["sigla_uf"] == "SP" for item in linhas)
    assert linhas[0]["posicao"] == 1
    assert linhas[0]["percentil_br"] is not None
    assert resp.json()["meta"]["indicadores"]["pib_2023"]["ano_ref"] == "2023"

    ruim = client.get(
        "/v1/ranking",
        params={"nivel": "municipio", "indicador": "share_pop_urbana", "normalizar": "per_capita"},
    )
    assert ruim.status_code == 422
    assert ruim.json()["erro"]["codigo"] == "NORMALIZACAO_INVALIDA"

    inj = client.get("/v1/valores", params={"nivel": "municipio", "indicador": "pib_2023;DROP"})
    assert inj.status_code == 400

    bloqueado = client.get("/v1/ranking", params={"nivel": "municipio", "indicador": "votos_2022"})
    assert bloqueado.status_code == 404

    csv_resp = client.get(
        "/v1/ranking",
        params={"nivel": "municipio", "indicador": "estab_ativos", "formato": "csv", "limite": 10},
    )
    assert csv_resp.status_code == 200
    texto = csv_resp.content.decode("utf-8-sig")
    assert texto.startswith("posicao;id;nome;")
    assert "Receita Federal" in texto
    assert "2026-11" in texto
    assert "3550308" in texto


def test_setor_colore_grade_e_soma_area(client):
    opcoes = client.get("/v1/setor/opcoes", params={"resolucao": "h3r7"})
    assert opcoes.status_code == 200
    codigos = {item["codigo"] for item in opcoes.json()["data"]}
    assert "G" in codigos
    grade = client.get(
        "/v1/setor/grade",
        params={"resolucao": "h3r7", "nivel": "secao", "codigo": "G", "celulas": "87a8100c1ffffff", "ano": 2024},
    )
    assert grade.status_code == 200
    data = grade.json()["data"]
    assert data["valores"] == [12]
    assert data["aberturas"] == [3]
    assert data["baixas"] == [1]
    assert data["total_ativos"] == 12
    densidade = client.get("/v1/setor/grade", params={"resolucao": "h3r7", "nivel": "secao", "codigo": "G", "celulas": "87a8100c1ffffff", "metrica": "densidade"})
    assert densidade.json()["data"]["valores"][0] == 12 / 5.1


def test_serie_marca_ano_parcial_e_crescimento(client):
    lugar = client.get("/v1/serie/lugar/3550308", params={"indicador": "pib"})
    assert lugar.status_code == 200
    data = lugar.json()["data"]
    assert [p["ano"] for p in data["municipio"]] == [2022, 2023]
    assert data["aproximacao_uf"] is True
    assert data["uf"][1]["valor"] == 1100
    assert data["brasil"][0]["valor"] == 1300
    weighted = client.get("/v1/serie/lugar/3550308", params={"indicador": "pib_per_capita"})
    national = weighted.json()["data"]["brasil"][0]["valor"]
    assert abs(national - (800 * 11000000 + 70 * 1200000) / 12200000) < 0.001
    mapa = client.get("/v1/serie/mapa", params={"nivel": "municipio", "indicador": "pib", "ano": 2023})
    assert mapa.status_code == 200
    assert mapa.json()["data"]["periodo_parcial"] is False
    cresc = client.get("/v1/serie/crescimento", params={"nivel": "municipio", "indicador": "pib", "ano_a": 2022, "ano_b": 2023})
    assert cresc.status_code == 200
    corpo = cresc.json()["data"]
    assert corpo["aviso_parcial"] is None
    assert corpo["linhas"][0]["id"] == "3550308"
    assert abs(corpo["linhas"][0]["variacao_pct"] - 25) < 0.01
    uf = client.get("/v1/serie/crescimento", params={"nivel": "uf", "indicador": "pib", "ano_a": 2022, "ano_b": 2023})
    assert uf.json()["data"]["aviso_parcial"]
    assert uf.json()["data"]["aproximacao_uf"] is True


def test_cadastro_transferido_para_overb2b(client):
    for suffix in ("", "/pontos", "/resumo", ".csv"):
        assert client.get("/v1/estabelecimentos" + suffix, params={"municipio": "3550308"}).status_code == 404


def test_rotulos_em_portugues(client):
    resp = client.get("/v1/meta/indicadores", params={"nivel": "municipio"})
    renda = next(item for item in resp.json()["data"] if item["indicador"] == "renda_media_responsavel")
    assert renda["rotulo"] == "Renda média do responsável pelo domicílio"
    assert renda["rotulo_curto"] == "Renda do responsável"
    assert renda["unidade"] == "R$ por mês"
    assert renda["periodo"] == "2022"
    assert "_" not in renda["rotulo"]
    assert "Censo 2022" in renda["descricao"]
    pib = next(item for item in resp.json()["data"] if item["indicador"] == "pib_2023")
    assert pib["rotulo"] == "PIB em 2023"
    assert pib["tema"] == "Economia e setor público"
    pop = next(item for item in resp.json()["data"] if item["indicador"] == "pop_censo2022")
    assert pop["rotulo"] == "População em 2022 (Censo)"
    assert pop["rotulo"] != "População do catálogo (habitantes)"
    curado = next(item for item in resp.json()["data"] if item["indicador"] == "teste_rotulo_v2")
    assert curado["rotulo"] == "Indicador de teste da curadoria"
    assert curado["descricao"] == "Descrição vinda da curadoria, e não do catálogo."
    assert curado["revisar"] is True
    nomes = {item["indicador"] for item in resp.json()["data"]}
    assert "cresc_emprego_12m" not in nomes
    busca = client.get("/v1/meta/indicadores", params={"nivel": "municipio", "q": "curadoria"})
    assert [item["indicador"] for item in busca.json()["data"]] == ["teste_rotulo_v2"]


def test_nomes_visiveis_sem_codigo_de_coluna(client):
    import re

    ano = re.compile(r"(?<!\d)(?:19|20)\d{2}(?!\d)")
    resp = client.get("/v1/meta/indicadores")
    assert resp.status_code == 200
    vistos = resp.json()["data"]
    assert vistos
    for item in vistos:
        nome = item["rotulo"]
        assert "_" not in nome, nome
        letras = [c for c in nome if c.isalpha()]
        assert not (len(letras) >= 2 and all(c.isupper() for c in letras)), nome
        resto = ano.sub(" ", nome)
        assert not re.search(r"\d{4,}", resto), nome
        assert item["rotulo"] != item["indicador"]
        assert item.get("rotulo_curto")
        assert len(item["rotulo_curto"]) <= 30


def test_ficha_municipio_fonte_e_comparacao(client):
    resp = client.get("/v1/lugar/municipio/3550308")
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["nome"] == "São Paulo"
    assert data["nome_uf"] == "São Paulo"
    assert data["sigla_uf"] == "SP"
    assert data["parecidos"]
    pib = None
    nota = None
    for tema in data["temas"]:
        for item in tema["indicadores"]:
            assert item["fonte"]
            assert item["ano_ref"]
            assert item["selo"]
            if item["indicador"] == "pib_2023":
                pib = item
            if item["indicador"] == "nota_teste":
                nota = item
    assert pib is not None
    assert pib["valor"] == 1_000_000_000_000
    assert pib["comparacao"]["tipo"] == "soma"
    assert pib["comparacao"]["agregado_uf"] == 1_080_000_000_000
    assert pib["comparacao"]["participacao_uf"] > 0.9
    assert pib["percentil_br"] == 100
    assert nota is not None
    assert nota["valor"] == "liga [CPF removido]"
    assert "123.456.789-09" not in resp.text


def test_ficha_sem_censo_avisa(client):
    resp = client.get("/v1/lugar/municipio/5101837")
    assert resp.status_code == 200
    assert resp.json()["data"]["avisos"]


def test_hexagono_e_bbox(client):
    ok = client.get(
        "/v1/valores",
        params={
            "nivel": "h3r7",
            "indicador": "empresas_ativas",
            "min_lon": -47,
            "min_lat": -24,
            "max_lon": -46,
            "max_lat": -23,
        },
    )
    assert ok.status_code == 200
    assert "87a8100c1ffffff" in ok.json()["data"]["ids"]
    share = client.get(
        "/v1/valores",
        params={
            "nivel": "h3r7",
            "indicador": "est_share_carro",
            "min_lon": -47,
            "min_lat": -24,
            "max_lon": -46,
            "max_lat": -23,
        },
    )
    assert share.status_code == 200
    valores = share.json()["data"]["valores"]
    assert 42 in valores

    grande = client.get(
        "/v1/valores",
        params={
            "nivel": "h3r8",
            "indicador": "pop_est",
            "min_lon": -70,
            "min_lat": -30,
            "max_lon": -35,
            "max_lat": 5,
        },
    )
    assert grande.status_code == 422
    assert grande.json()["erro"]["codigo"] == "ZOOM_INSUFICIENTE"

    ficha = client.get("/v1/lugar/h3r7/87a8100c1ffffff")
    assert ficha.status_code == 200
    assert "Sé" in ficha.json()["data"]["nome"]
    assert ficha.json()["data"]["cod_municipio"] == "3550308"


def test_cors_nao_e_curinga(client):
    resp = client.get("/health", headers={"Origin": "https://evil.example"})
    assert resp.headers.get("access-control-allow-origin") != "*"
    permitido = client.get("/health", headers={"Origin": "http://web:3000"})
    assert permitido.headers.get("access-control-allow-origin") == "http://web:3000"


def test_geo_leve_por_uf(client):
    uf = client.get("/v1/geo/uf", params={"detalhe": "baixo"})
    assert uf.status_code == 200
    corpo = uf.json()
    assert corpo["type"] == "FeatureCollection"
    assert corpo["features"][0]["properties"]["sigla_uf"] == "SP"
    assert "coordinates" in corpo["features"][0]["geometry"]

    mun = client.get("/v1/geo/municipios", params={"uf": "SP", "detalhe": "medio"})
    assert mun.status_code == 200
    feats = mun.json()["features"]
    assert len(feats) == 1
    assert feats[0]["properties"]["cod_municipio_ibge"] == "3550308"

    vazio = client.get("/v1/geo/municipios", params={"uf": "RJ", "detalhe": "medio"})
    assert vazio.status_code == 200
    assert vazio.json()["features"] == []

    sem_uf = client.get("/v1/geo/municipios", params={"detalhe": "medio"})
    assert sem_uf.status_code == 400


def test_area_totais_soma_e_pondera(client):
    resp = client.post(
        "/v1/area/totais",
        json={
            "nivel": "h3r7",
            "anel": [[-46.8, -23.7], [-46.4, -23.7], [-46.4, -23.4], [-46.8, -23.4], [-46.8, -23.7]],
        },
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["celulas_com_dado"] == 2
    restored = client.get("/v1/area/celulas", params={"ids": ",".join(data["ids"])})
    assert restored.json()["data"]["totais"] == data["totais"]
    invalid = client.get("/v1/area/celulas", params={"ids": "8" * 15})
    assert invalid.status_code == 400
    por_nome = {item["indicador"]: item for item in data["totais"]}
    assert por_nome["pop_est"]["agregacao"] == "soma"
    assert por_nome["pop_est"]["valor"] == 11_000
    assert por_nome["pop_est"]["ano_ref"]
    assert por_nome["empresas_ativas"]["valor"] == 480
    renda = por_nome["indice_poder_consumo"]
    assert renda["agregacao"] == "media_ponderada_pop"
    assert renda["nota"]
    # (75*8000 + 55*3000) / 11000
    assert abs(renda["valor"] - (75 * 8000 + 55 * 3000) / 11000) < 0.01

    circulo = client.post(
        "/v1/area/totais",
        json={"nivel": "h3r7", "circulo": {"lon": -46.63, "lat": -23.55, "raio_m": 8000}},
    )
    assert circulo.status_code == 200
    assert circulo.json()["data"]["celulas_com_dado"] >= 1

    ruim = client.post("/v1/area/totais", json={"nivel": "h3r7", "anel": [[0, 0], [1, 1]]})
    assert ruim.status_code == 400


def test_geocode_cai_no_nominatim_se_photon_falha(client, monkeypatch):
    import httpx

    import app.territory.geocode as geocode_mod

    geocode_mod._cache.clear()
    geocode_mod._chamadas.clear()

    def photon_ruim(q: str):
        raise httpx.HTTPStatusError(
            "400 lang",
            request=httpx.Request("GET", "https://photon.komoot.io/api/"),
            response=httpx.Response(400, json={"lang": [{"message": "Language is not supported"}]}),
        )

    def nominatim_ok(q: str):
        return [
            {
                "lat": "-23.561414",
                "lon": "-46.655881",
                "name": "Avenida Paulista",
                "display_name": "Avenida Paulista, São Paulo",
                "address": {"road": "Avenida Paulista", "city": "São Paulo", "state": "São Paulo", "country_code": "br"},
            }
        ]

    monkeypatch.setattr(geocode_mod, "consultar_photon", photon_ruim)
    monkeypatch.setattr(geocode_mod, "consultar_nominatim", nominatim_ok)
    resp = client.get("/v1/geocode", params={"q": "Avenida Paulista"})
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data[0]["nome"] == "Avenida Paulista"
    assert data[0]["lat"] == -23.561414
    assert "São Paulo" in data[0]["detalhe"]


def test_geocode_filtra_brasil_e_limita(client, monkeypatch):
    import app.territory.geocode as geocode_mod

    geocode_mod._cache.clear()
    geocode_mod._chamadas.clear()
    monkeypatch.setenv("RADAR_GEOCODE_POR_MINUTO", "2")

    def falso(q: str):
        return {
            "features": [
                {"geometry": {"coordinates": [-46.633, -23.55]}, "properties": {"name": "Avenida Paulista", "city": "São Paulo", "state": "São Paulo", "countrycode": "BR"}},
                {"geometry": {"coordinates": [2.35, 48.86]}, "properties": {"name": "Paris", "countrycode": "FR", "country": "France"}},
            ]
        }

    monkeypatch.setattr(geocode_mod, "consultar_photon", falso)
    resp = client.get("/v1/geocode", params={"q": "paulista"})
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert len(data) == 1
    assert data[0]["nome"] == "Avenida Paulista"
    assert data[0]["lat"] == -23.55
    de_novo = client.get("/v1/geocode", params={"q": "paulista"})
    assert de_novo.status_code == 200
    outro = client.get("/v1/geocode", params={"q": "liberdade"})
    assert outro.status_code == 200
    estourou = client.get("/v1/geocode", params={"q": "bairro novo"})
    assert estourou.status_code == 429


def test_mediana_brasil_e_uf(client):
    resp = client.get("/v1/mediana", params={"nivel": "municipio", "indicador": "pop_censo2022", "uf": "SP"})
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["mediana_br"] == 6_200_000
    assert data["mediana_uf"] == 6_100_000
    assert data["ano_ref"] == "2022"
    h3 = client.get("/v1/mediana", params={"nivel": "h3r7", "indicador": "pop_est", "uf": "SP"})
    assert h3.status_code == 200
    assert h3.json()["data"]["mediana_br"] == 5_500
    assert client.get("/v1/mediana", params={"nivel": "municipio", "indicador": "nao_existe"}).status_code == 404


def test_meta_ufs_devolve_nome_por_extenso(client):
    resp = client.get("/v1/meta/ufs")
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data
    siglas = [item["sigla_uf"] for item in data]
    assert siglas == sorted(siglas)
    paulo = next(item for item in data if item["sigla_uf"] == "SP")
    assert paulo["nome"] == "São Paulo"
    assert paulo["regiao"] == "Sudeste"
    assert "_" not in paulo["nome"]
    assert paulo["nome"] != paulo["nome"].upper()


def test_busca_e_geo(client):
    resp = client.get("/v1/busca", params={"q": "sao paulo"})
    assert resp.status_code == 200
    achados = resp.json()["data"]
    assert achados[0]["id"] == "3550308"
    assert {"nivel": "uf", "id": "SP"}.items() <= achados[1].items()
    assert achados[1]["nome"] == "São Paulo"
    assert client.get("/v1/busca", params={"q": "sp"}).json()["data"][0]["nivel"] == "uf"
    ranking_uf = client.get("/v1/ranking", params={"nivel": "uf", "indicador": "pop_censo2022"}).json()["data"]
    assert all(len(linha["nome"]) > 2 for linha in ranking_uf)
    geo = client.get("/v1/geo/uf")
    assert geo.status_code == 200
    assert geo.json()["type"] == "FeatureCollection"


def test_resposta_json_troca_nan_por_null():
    from app.territory.main import RespostaJSON

    corpo = RespostaJSON({"a": float("nan"), "b": [1.5, float("inf")], "c": {"d": None}}).body
    assert json.loads(corpo) == {"a": None, "b": [1.5, None], "c": {"d": None}}


def test_ficha_uf_tem_nome_resumo_e_posicao_entre_estados(client):
    data = client.get("/v1/lugar/uf/SP").json()["data"]
    assert data["nome"] == "São Paulo"
    assert data["nome_uf"] == "São Paulo"
    assert data["resumo"], "o estado precisa dos mesmos números de abertura que o município"
    campo = data["resumo"][0]
    assert campo["posicao_br"] is not None and campo["n_br"] >= 1


def test_series_saem_com_nome_legivel(client):
    series = client.get("/v1/serie/indicadores").json()["data"]
    assert series
    for serie in series:
        assert serie["rotulo"] and "_" not in serie["rotulo"]
        assert {"unidade", "tema", "ano_min", "ano_max", "tem_parcial"} <= set(serie)


def test_resumo_usa_a_edicao_mais_recente_e_destaques_em_frase_direta(client):
    data = client.get("/v1/lugar/municipio/3550308").json()["data"]
    resumo = [campo["indicador"] for campo in data["resumo"]]
    assert "pop_estimada_2025" in resumo, "o nome do resumo vai sem a data e casa com a edição que existir"
    assert all(campo["valor"] is not None for campo in data["resumo"])
    assert len(data["insights"]) <= 3
    assert all("percentil" not in item["texto"].lower() for item in data["insights"])


def test_retangulo_do_mapa_filtra_latitude_e_longitude(client):
    """O filtro trocava os limites (longitude entre min_lon e min_lat) e devolvia células de fora do retângulo."""
    base = {"nivel": "h3r7", "indicador": "empresas_ativas", "min_lon": -47, "max_lon": -46}
    dentro = client.get("/v1/valores", params={**base, "min_lat": -24, "max_lat": -23}).json()["data"]["ids"]
    assert "87a8100c1ffffff" in dentro
    ao_norte = client.get("/v1/valores", params={**base, "min_lat": -23.5, "max_lat": -23}).json()["data"]["ids"]
    assert "87a8100c1ffffff" not in ao_norte, "a célula está em -23,55 de latitude: fica fora de -23,5 a -23"
    a_leste = client.get("/v1/valores", params={**base, "min_lon": -46.5, "max_lon": -46, "min_lat": -24, "max_lat": -23}).json()["data"]["ids"]
    assert "87a8100c1ffffff" not in a_leste


def test_cada_tema_diz_quais_indicadores_abrem_a_ficha(client):
    data = client.get("/v1/lugar/municipio/3550308").json()["data"]
    for tema in data["temas"]:
        com_valor = {campo["indicador"] for campo in tema["indicadores"] if campo["valor"] is not None}
        assert set(tema["principais"]) <= com_valor, "principal sem valor ocuparia espaço vazio na ficha"
        assert len(tema["principais"]) <= 6
    populacao = next(t for t in data["temas"] if t["tema"] == "População e domicílios")
    assert populacao["principais"][0] == "pop_estimada_2025", "pop_estimada casa com a edição que existir"


def test_sem_dados_e_sem_token_o_servico_sobe_e_avisa(tmp_path, monkeypatch):
    """Instalação que não tem o token dos dados: o serviço não entra em laço de reinício e diz que está sem dados."""
    from fastapi.testclient import TestClient

    from app.territory.main import app

    monkeypatch.setenv("DATA_DIR", str(tmp_path / "vazio"))
    monkeypatch.setenv("DATAPACK_GITHUB_TOKEN", "")
    aberto = getattr(app.state, "store", None)  # o app é o mesmo dos outros testes: o estado deles volta no fim
    try:
        with TestClient(app) as vazio:
            assert vazio.get("/health").json() == {"status": "sem_dados", "release": None, "indicadores": 0}
            resp = vazio.get("/v1/busca", params={"q": "sao paulo"})
            assert resp.status_code == 503
            assert resp.json()["erro"]["codigo"] == "SEM_DADOS"
    finally:
        app.state.store = aberto
