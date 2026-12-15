"""Regras de LGPD e de escopo do MVP: só agregado territorial, sem política."""

from __future__ import annotations

import re

# Coluna de contato ou de pessoa. Contagens agregadas (`com_email`, `sem_cnpj`) ficam.
_COLUNA_PROIBIDA = re.compile(
    r"(cpf|cnpj_basico|(^|_)cnpj($|_)|telefone|nome_socio|socio_pf|"
    r"eleic|eleitor|partido|candidato|(^|_)votos?($|_)|filiacao|doacao_eleit|tse_)",
    re.IGNORECASE,
)
_FONTE_PROIBIDA = re.compile(
    r"tribunal superior eleitoral|\bTSE\b|elei[cç][aã]o|partido pol[ií]tico",
    re.IGNORECASE,
)
_CPF = re.compile(r"\d{3}\.?\d{3}\.?\d{3}-?\d{2}")
_CNPJ = re.compile(r"\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}")
_ANO = re.compile(r"20\d{2}")


def coluna_proibida(nome: str) -> bool:
    n = nome.lower()
    if re.search(r"(^|_)emails?($|_)", n) and "com_email" not in n and "n_email" not in n:
        return True
    if "com_email" in n or "sem_cnpj" in n or "n_email" in n:
        return bool(re.search(r"cpf|telefone|socio|eleic|partido|candidato|(^|_)votos?($|_)", n))
    return bool(_COLUNA_PROIBIDA.search(n))


def fonte_proibida(fonte: str | None) -> bool:
    return bool(fonte and _FONTE_PROIBIDA.search(fonte))


def ano_permitido(ano_ref: str | None) -> bool:
    """Bloqueia indicador cuja referência mais recente é anterior a 2022.

    Textos mistos ('bens 2023; renda 2022') passam. Sem ano explícito, passa:
    o datapack já declara que toda coluna é de 2022 em diante.
    """

    anos = [int(a) for a in _ANO.findall(ano_ref or "")]
    if not anos:
        return True
    return max(anos) >= 2022


def redigir_texto(valor: str) -> str:
    valor = _CPF.sub("[CPF removido]", valor)
    valor = _CNPJ.sub("[CNPJ removido]", valor)
    return valor


def classificar_selo(texto: str | None) -> str:
    t = (texto or "").lower()
    if "amostra" in t or "estimativa amostral" in t:
        return "amostral"
    if "índice sintet" in t or "indice sintet" in t or t.strip() in {"índice", "indice"}:
        return "indice"
    if "estimad" in t:
        return "estimado"
    if "medid" in t:
        return "medido"
    if "identificador" in t or "metadado" in t or "geometria" in t:
        return "referencia"
    return "referencia"
