from app.territory.politica import ano_permitido, coluna_proibida, redigir_texto
from app.territory.unidade import classificar_unidade, normalizacoes_validas


def test_fracao_catalogo_vira_percentual():
    ajuste = classificar_unidade(
        "share_pop_urbana",
        "fração (0–1)",
        valor_min=0.07,
        valor_max=1.0,
    )
    assert ajuste.fator == 100
    assert ajuste.unidade_exibicao == "%"
    assert ajuste.nota


def test_percentual_de_verdade_nao_multiplica():
    ajuste = classificar_unidade(
        "ans_cobertura_plano_medico_pct",
        "%",
        valor_min=0,
        valor_max=69.6,
        p50=5.45,
        p95=33.7,
    )
    assert ajuste.fator == 1
    assert ajuste.nota is None


def test_percentual_que_e_fracao_com_outlier():
    ajuste = classificar_unidade(
        "cresc_emprego_12m",
        "%",
        valor_min=-1,
        valor_max=27.6,
        p50=0.013,
        p95=0.21,
    )
    assert ajuste.fator == 100
    assert "fração" in (ajuste.nota or "")


def test_alfabetizacao_fracao_rotulada_como_percentual():
    ajuste = classificar_unidade(
        "taxa_alfabetizacao_15mais",
        "%",
        valor_min=0.65,
        valor_max=1.89,
        p50=0.91,
        p95=1.08,
    )
    assert ajuste.fator == 100


def test_densidade_nao_e_km2():
    ajuste = classificar_unidade(
        "densidade_hab_km2",
        "km²",
        valor_min=0.15,
        valor_max=13416,
    )
    assert ajuste.unidade_exibicao == "hab/km²"
    assert ajuste.fator == 1


def test_normalizacao_de_contagem_e_de_taxa():
    assert normalizacoes_validas("pib_2023", "R$", "R$") == ["total", "por_km2", "per_capita"]
    assert normalizacoes_validas("share_pop_urbana", "fração (0–1)", "%") == ["total"]
    assert normalizacoes_validas("estab_ativos_por_km2", "por km²", "por km²") == ["total"]
    assert "per_capita" not in normalizacoes_validas("aberturas_12m_por_mil_hab", "por mil hab.", "por mil hab.")


def test_politica_lgpd_e_ano():
    assert coluna_proibida("cpf_socio")
    assert coluna_proibida("votos_2022")
    assert not coluna_proibida("estab_ativos_com_email")
    assert not coluna_proibida("amostra22_pct_conta_propria_sem_cnpj")
    assert not ano_permitido("2019")
    assert ano_permitido("2022 e 2024")
    assert ano_permitido("bens 2023; renda e amostra 2022")
    assert "[CPF removido]" in redigir_texto("liga 123.456.789-09 agora")
    assert "123.456.789-09" not in redigir_texto("liga 123.456.789-09 agora")
