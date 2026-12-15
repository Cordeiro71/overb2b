"""Rótulos e descrições em português para cada indicador do catálogo.

Os principais estão revisados à mão. Os demais saem de uma heurística de
tokens (acentos, siglas e a unidade), nunca do nome cru da coluna.
"""

from __future__ import annotations

import re

# (rótulo, descrição curta)
CURADOS: dict[str, tuple[str, str]] = {
    "massa_renda_mensal_rs": (
        "Massa de renda mensal (R$)",
        "Soma da renda mensal dos responsáveis pelos domicílios do município.",
    ),
    "massa_renda_mensal_est": (
        "Massa de renda mensal estimada (R$)",
        "Renda mensal estimada na célula, por dasimetria a partir do setor censitário.",
    ),
    "massa_renda_mensal_est_por_km2": (
        "Massa de renda mensal por km² (R$)",
        "Renda mensal estimada dividida pela área da célula.",
    ),
    "indice_poder_consumo": (
        "Índice de poder de consumo",
        "Índice estimado (0 a 100) de capacidade de consumo, a partir de renda e bens.",
    ),
    "indice_bens_duraveis": (
        "Índice de bens duráveis",
        "Índice estimado da presença de bens duráveis nos domicílios.",
    ),
    "pop_censo2022": (
        "População (Censo 2022)",
        "População residente no Censo Demográfico de 2022.",
    ),
    "pop_estimada_2025": (
        "População estimada (2025)",
        "Estimativa oficial de população para 2025.",
    ),
    "pop_estimada_2026": (
        "População estimada (2026)",
        "Estimativa oficial de população para 2026.",
    ),
    "pop_est": (
        "População estimada da célula",
        "População da célula H3, estimada por dasimetria dos domicílios.",
    ),
    "worldpop_pop_2025": (
        "População WorldPop (2025)",
        "Estimativa independente de população, modelo WorldPop 2025.",
    ),
    "estab_ativos": (
        "Estabelecimentos ativos",
        "Estabelecimentos com situação cadastral ativa na Receita Federal.",
    ),
    "empresas_ativas": (
        "Empresas ativas",
        "Empresas ativas com endereço na célula.",
    ),
    "empresas_ativas_por_km2": (
        "Empresas ativas por km²",
        "Empresas ativas divididas pela área da célula.",
    ),
    "pib_2023": (
        "PIB (2023, R$)",
        "Produto interno bruto a preços correntes, referência 2023.",
    ),
    "pib_per_capita_2023_aprox": (
        "PIB per capita (2023, R$)",
        "PIB de 2023 dividido pela população. É uma aproximação.",
    ),
    "pib_per_capita_2023_ibge": (
        "PIB per capita oficial (2023, R$)",
        "PIB per capita publicado pelo IBGE para 2023.",
    ),
    "pib_per_capita_2022": (
        "PIB per capita (2022, R$)",
        "PIB per capita de 2022.",
    ),
    "renda_media_responsavel": (
        "Renda média do responsável pelo domicílio (R$)",
        "Renda média mensal da pessoa responsável pelo domicílio, Censo 2022.",
    ),
    "renda_media_resp_est": (
        "Renda média do responsável (estimada, R$)",
        "Renda média estimada na célula, por dasimetria.",
    ),
    "enem_2023_renda_familiar_media_rs": (
        "Renda familiar média no Enem (2023, R$)",
        "Renda familiar média declarada pelos inscritos no Enem 2023.",
    ),
    "area_km2": (
        "Área (km²)",
        "Área territorial de referência, em quilômetros quadrados.",
    ),
    "densidade_hab_km2": (
        "Densidade demográfica (hab./km²)",
        "Habitantes por quilômetro quadrado. O catálogo marca a unidade como km² por engano.",
    ),
    "share_pop_urbana": (
        "População urbana (%)",
        "Parcela da população que vive em área urbana. O arquivo guarda fração de 0 a 1.",
    ),
    "aberturas_12m": (
        "Aberturas de empresas (12 meses)",
        "Estabelecimentos que abriram nos 12 meses da referência.",
    ),
    "aberturas_12m_por_mil_hab": (
        "Aberturas de empresas por mil habitantes",
        "Aberturas nos últimos 12 meses para cada mil habitantes.",
    ),
    "domicilios_part_ocupados": (
        "Domicílios particulares ocupados",
        "Domicílios particulares com morador, Censo 2022.",
    ),
    "dom_ocup_est": (
        "Domicílios ocupados (estimados)",
        "Domicílios ocupados estimados na célula.",
    ),
    "cresc_emprego_12m": (
        "Crescimento do emprego (12 meses, %)",
        "Variação do emprego formal em 12 meses. Valores perto de 0 a 1 no arquivo são fração.",
    ),
    "taxa_alfabetizacao_15mais": (
        "Taxa de alfabetização, 15 anos ou mais (%)",
        "Pessoas de 15 anos ou mais que sabem ler e escrever.",
    ),
    "share_domicilios_bf": (
        "Domicílios no Bolsa Família (%)",
        "Parcela de domicílios com benefício do Bolsa Família.",
    ),
    "ans_cobertura_plano_medico_pct": (
        "Cobertura de plano de saúde (%)",
        "Percentual da população com plano de saúde médico.",
    ),
    "escolas_ativas": (
        "Escolas ativas",
        "Escolas da educação básica em atividade.",
    ),
    "estab_saude": (
        "Estabelecimentos de saúde",
        "Estabelecimentos cadastrados na rede de saúde.",
    ),
    "ideb_ai_publica_2025": (
        "IDEB dos anos iniciais, rede pública (2025)",
        "Índice de desenvolvimento da educação básica, anos iniciais do ensino fundamental.",
    ),
    "ideb_af_publica_2025": (
        "IDEB dos anos finais, rede pública (2025)",
        "IDEB dos anos finais do ensino fundamental na rede pública.",
    ),
    "ideb_em_publica_2025": (
        "IDEB do ensino médio, rede pública (2025)",
        "IDEB do ensino médio na rede pública.",
    ),
}

TOKENS: dict[str, str] = {
    "aberturas": "aberturas",
    "acessos": "acessos",
    "acidentes": "acidentes",
    "agua": "água",
    "alfabetizacao": "alfabetização",
    "alimentacao": "alimentação",
    "amostra": "amostra",
    "ans": "ANS",
    "anp": "ANP",
    "ano": "ano",
    "anos": "anos",
    "ap": "área de ponderação",
    "area": "área",
    "armazen": "armazém",
    "armazens": "armazéns",
    "ativos": "ativos",
    "atlas": "Atlas",
    "automovel": "automóvel",
    "bairros": "bairros",
    "basica": "básica",
    "bcb": "BCB",
    "benef": "beneficiários",
    "blf": "banda larga fixa",
    "bovinos": "bovinos",
    "capag": "CAPAG",
    "caged": "CAGED",
    "capital": "capital",
    "car": "CAR",
    "carteira": "carteira",
    "cat": "acidentes de trabalho",
    "cempre": "CEMPRE",
    "censup": "Censo da educação superior",
    "clinicas": "clínicas",
    "cnefe": "CNEFE",
    "cobertura": "cobertura",
    "com": "com",
    "comex": "comércio exterior",
    "comercio": "comércio",
    "conab": "CONAB",
    "consumo": "consumo",
    "consultorios": "consultórios",
    "conta": "conta",
    "cresc": "crescimento",
    "custeio": "custeio",
    "densidade": "densidade",
    "dengue": "dengue",
    "desp": "despesa",
    "deter": "DETER",
    "dias": "dias",
    "dom": "domicílios",
    "domicilio": "domicílio",
    "domicilios": "domicílios",
    "doses": "doses",
    "educ": "educação",
    "educacao": "educação",
    "email": "e-mail",
    "emp": "empresas",
    "emprego": "emprego",
    "empresas": "empresas",
    "enem": "Enem",
    "energia": "energia",
    "esgoto": "esgoto",
    "estab": "estabelecimentos",
    "estban": "ESTBAN",
    "exp": "exportações",
    "familiar": "familiar",
    "familias": "famílias",
    "fed": "federais",
    "fibra": "fibra",
    "fob": "FOB",
    "frota": "frota",
    "funcao": "função",
    "galinaceos": "galináceos",
    "gd": "geração distribuída",
    "hab": "habitantes",
    "homicidios": "homicídios",
    "hospedagem": "hospedagem",
    "icms": "ICMS",
    "ideb": "IDEB",
    "ifdm": "IFDM",
    "ifgf": "IFGF",
    "imp": "importações",
    "indice": "índice",
    "inmet": "INMET",
    "inss": "INSS",
    "internacoes": "internações",
    "ipca": "IPCA",
    "jucesp": "JUCESP",
    "km": "km",
    "lixo": "lixo",
    "massa": "massa",
    "matriculas": "matrículas",
    "mb": "MapBiomas",
    "mcmv": "Minha Casa Minha Vida",
    "media": "média",
    "medio": "médio",
    "medico": "médico",
    "mei": "MEI",
    "mensal": "mensal",
    "mil": "mil",
    "moto": "motos",
    "movel": "móvel",
    "municipio": "município",
    "nascidos": "nascidos",
    "n": "número de",
    "ob": "edificações",
    "obitos": "óbitos",
    "obras": "obras",
    "ocup": "ocupados",
    "odonto": "odontológico",
    "pam": "PAM",
    "pct": "percentual",
    "per": "per",
    "capita": "capita",
    "pessoal": "pessoal",
    "pib": "PIB",
    "pix": "Pix",
    "plano": "plano",
    "pnad": "PNAD",
    "pnadc": "PNAD Contínua",
    "pncp": "PNCP",
    "pni": "vacinação",
    "pop": "população",
    "por": "por",
    "ppm": "PPM",
    "preco": "preço",
    "privadas": "privadas",
    "prodes": "PRODES",
    "propria": "própria",
    "publico": "público",
    "publica": "pública",
    "rec": "receita",
    "renda": "renda",
    "rend": "rendimento",
    "resp": "do responsável",
    "responsavel": "do responsável",
    "rfb": "Receita Federal",
    "rreo": "RREO",
    "rs": "em R$",
    "saldo": "saldo",
    "samp": "saneamento",
    "saude": "saúde",
    "sc": "score",
    "secao": "seção",
    "share": "parcela",
    "siconfi": "Siconfi",
    "sicor": "crédito rural",
    "sigmine": "SIGMINE",
    "sih": "internações",
    "sim": "mortalidade",
    "sinan": "notificações",
    "sinasc": "nascidos vivos",
    "sinesp": "SINESP",
    "sinisa": "SINISA",
    "superior": "superior",
    "taxa": "taxa",
    "total": "total",
    "transf": "transferências",
    "urbana": "urbana",
    "usd": "em US$",
    "valor": "valor",
    "var": "variação",
    "veiculos": "veículos",
    "worldpop": "WorldPop",
}

_SUFIXOS = (
    ("_por_km2", " por km²"),
    ("_por_mil_hab", " por mil habitantes"),
    ("_per_capita", " per capita"),
    ("_per_capita_l_dia", " per capita (litros por dia)"),
)

_SIGLAS = {"pib", "ideb", "ibge", "ans", "anp", "ifdm", "ifgf", "pnad", "ipca", "icms", "caged", "mei"}


def _capitalizar(frase: str) -> str:
    frase = re.sub(r"\s+", " ", frase).strip()
    if not frase:
        return frase
    return frase[0].upper() + frase[1:]


def _traduzir_miolo(miolo: str) -> str:
    partes: list[str] = []
    tokens = [tok for tok in miolo.split("_") if tok]
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok == "n" and i + 1 < len(tokens):
            seguinte = TOKENS.get(tokens[i + 1], tokens[i + 1])
            partes.append(f"número de {seguinte}")
            i += 2
            continue
        if re.fullmatch(r"20\d{2}", tok) or tok.isdigit():
            partes.append(tok)
        else:
            partes.append(TOKENS.get(tok, tok))
        i += 1
    return " ".join(partes)


def rotulo_e_descricao(indicador: str, unidade: str | None = None, tema: str | None = None) -> tuple[str, str]:
    if indicador in CURADOS:
        return CURADOS[indicador]
    base = indicador
    complemento = ""
    for sufixo, texto in _SUFIXOS:
        if base.endswith(sufixo):
            base = base[: -len(sufixo)]
            complemento += texto
            break
    meses = re.search(r"_(\d+)m$", base)
    if meses:
        base = base[: meses.start()]
        complemento += f" ({meses.group(1)} meses)"
    if base.endswith("_est"):
        base = base[: -len("_est")]
        complemento += " (estimada)"
    frase = _capitalizar(_traduzir_miolo(base) + complemento)
    unidade_limpa = (unidade or "").strip()
    if unidade_limpa and unidade_limpa not in {"—", "contagem", "texto", "código", "texto/código", "data"}:
        if unidade_limpa not in frase and unidade_limpa.lower() not in frase.lower():
            frase = f"{frase} ({unidade_limpa})"
    tema_txt = (tema or "deste território").strip()
    descricao = f"{frase}. Indicador de {tema_txt[0].lower() + tema_txt[1:] if tema_txt else 'território'}."
    return frase, descricao


def rotulo(indicador: str, unidade: str | None = None, tema: str | None = None) -> str:
    return rotulo_e_descricao(indicador, unidade, tema)[0]


def descricao(indicador: str, unidade: str | None = None, tema: str | None = None) -> str:
    return rotulo_e_descricao(indicador, unidade, tema)[1]


NOMES_UF = {
    "AC": "Acre",
    "AL": "Alagoas",
    "AM": "Amazonas",
    "AP": "Amapá",
    "BA": "Bahia",
    "CE": "Ceará",
    "DF": "Distrito Federal",
    "ES": "Espírito Santo",
    "GO": "Goiás",
    "MA": "Maranhão",
    "MG": "Minas Gerais",
    "MS": "Mato Grosso do Sul",
    "MT": "Mato Grosso",
    "PA": "Pará",
    "PB": "Paraíba",
    "PE": "Pernambuco",
    "PI": "Piauí",
    "PR": "Paraná",
    "RJ": "Rio de Janeiro",
    "RN": "Rio Grande do Norte",
    "RO": "Rondônia",
    "RR": "Roraima",
    "RS": "Rio Grande do Sul",
    "SC": "Santa Catarina",
    "SE": "Sergipe",
    "SP": "São Paulo",
    "TO": "Tocantins",
}


def nome_uf(sigla: str | None) -> str | None:
    if not sigla:
        return None
    return NOMES_UF.get(str(sigla).upper(), str(sigla))


NIVEL_ROTULO = {
    "uf": "UF",
    "municipio": "Município",
    "h3r7": "Hexágono H3 r7",
    "h3r8": "Hexágono H3 r8",
}

TABELA_NIVEL = {
    "perfil_uf": "uf",
    "perfil_municipio": "municipio",
    "perfil_grade_h3r7": "h3r7",
    "perfil_grade_h3r8": "h3r8",
}
