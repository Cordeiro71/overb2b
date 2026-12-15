"""Rótulos revisados à mão. O CSV da release manda no nome, na unidade e no tema."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

from .rotulos import TABELA_NIVEL


def _bool(valor: str | None) -> bool:
    return (valor or "").strip().lower() in {"1", "true", "sim", "yes"}


def _fator(valor: str | None) -> float:
    try:
        numero = float((valor or "1").replace(",", "."))
    except ValueError:
        return 1.0
    if numero != numero or numero == 0:
        return 1.0
    return numero


@dataclass(frozen=True)
class RotuloCurado:
    tabela: str
    nivel: str
    indicador: str
    nome: str
    nome_curto: str
    unidade: str
    fator: float
    periodo: str
    descricao: str
    tema: str
    ocultar: bool
    revisar: bool


class Curadoria:
    def __init__(self, linhas: list[RotuloCurado]):
        self.por_tabela = {(linha.tabela, linha.indicador): linha for linha in linhas}
        self.por_nivel: dict[tuple[str, str], RotuloCurado] = {}
        self.por_indicador: dict[str, list[RotuloCurado]] = {}
        for linha in linhas:
            self.por_indicador.setdefault(linha.indicador, []).append(linha)
            chave = (linha.nivel, linha.indicador)
            atual = self.por_nivel.get(chave)
            if atual is None or (linha.tabela.startswith("perfil_") and not atual.tabela.startswith("perfil_")):
                self.por_nivel[chave] = linha

    @classmethod
    def carregar(cls, path: Path) -> Curadoria:
        if not path.exists():
            return cls([])
        linhas: list[RotuloCurado] = []
        with path.open(newline="", encoding="utf-8-sig") as handle:
            for row in csv.DictReader(handle):
                indicador = (row.get("indicador") or "").strip()
                chave = (row.get("tabela/nivel") or row.get("tabela") or "").strip()
                if not indicador or not chave or "/" not in chave:
                    continue
                tabela, nivel = chave.split("/", 1)
                nome = (row.get("nome") or "").strip()
                if not nome:
                    continue
                curto = (row.get("nome_curto") or "").strip() or nome
                linhas.append(
                    RotuloCurado(
                        tabela=tabela.strip(),
                        nivel=nivel.strip(),
                        indicador=indicador,
                        nome=nome,
                        nome_curto=curto,
                        unidade=(row.get("unidade_exibicao") or "").strip(),
                        fator=_fator(row.get("fator")),
                        periodo=(row.get("periodo") or "").strip(),
                        descricao=(row.get("descricao") or "").strip(),
                        tema=(row.get("tema") or "").strip(),
                        ocultar=_bool(row.get("ocultar")),
                        revisar=_bool(row.get("revisar")),
                    )
                )
        return cls(linhas)

    def obter(self, tabela: str, indicador: str) -> RotuloCurado | None:
        hit = self.por_tabela.get((tabela, indicador))
        if hit:
            return hit
        nivel = TABELA_NIVEL.get(tabela)
        if nivel:
            por_nivel = self.por_nivel.get((nivel, indicador))
            if por_nivel:
                return por_nivel
        mesmos = self.por_indicador.get(indicador) or []
        nomes = {linha.nome for linha in mesmos if not linha.ocultar}
        if len(nomes) == 1:
            return next(linha for linha in mesmos if linha.nome in nomes)
        return None
