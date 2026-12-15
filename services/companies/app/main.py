"""Motor privado do catálogo de empresas do OverB2B. Acesso pela aplicação web."""
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Any, Literal
import os
import re

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from .store import Store
from .territory.main import app as territory, lifespan as territory_lifespan
from .datapack import garantir_datapack
from .empresas import (
    METODOS, PORTES, _referencia, _sem_acento, exportar_csv, listar as listar_empresas,
    pontos as pontos_empresas, resumo as resumo_empresas,
)

_MUN = re.compile(r"^[0-9]{7}$")


@asynccontextmanager
async def lifespan(app: FastAPI):
    root = Path(os.getenv("DATA_DIR", "/data"))
    token = os.getenv("DATAPACK_GITHUB_TOKEN", "").strip()
    app.state.store = None
    if token or (root / "estabelecimentos.parquet").is_file():
        garantir_datapack(root, token=token, tag=os.getenv("DATAPACK_TAG") or "datapack-v1",
                          repo=os.getenv("DATAPACK_REPO") or "Cordeiro71/br-dados-site")
        app.state.store = Store(root)
    try:
        async with territory_lifespan(territory):
            yield
    finally:
        if app.state.store is not None:
            app.state.store.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


app.mount("/territory", territory)


def _erro(status, codigo, mensagem):
    return HTTPException(status, {"codigo": codigo, "mensagem": mensagem})


@app.exception_handler(HTTPException)
async def handler(_request: Request, exc: HTTPException):
    return JSONResponse({"erro": exc.detail}, status_code=exc.status_code)


def store() -> Store:
    if app.state.store is None:
        raise _erro(503, "SEM_DADOS", "O cadastro de empresas ainda não foi instalado.")
    return app.state.store


def envelope(data):
    return {"data": data}


@app.get("/health")
def health():
    if app.state.store is None:
        return {"status": "sem_dados"}
    return {"status": "ok", "data_ref": _referencia(store()), "territory": territory.state.store is not None}


@app.get("/v1/busca")
def busca(q: str = Query(min_length=2, max_length=80)):
    key = _sem_acento(q).replace("/", " ").replace(",", " ").replace("-", " ")
    key = " ".join(key.split())
    rows = []
    for code, name, uf, lat, lon in store().cities:
        label = _sem_acento(f"{name} {uf}").replace("-", " ")
        if key and (key in label or code.startswith(key)):
            rows.append((not (key in (code, label, _sem_acento(name))), not label.startswith(key), name,
                         {"id": code, "nome": name, "uf": uf, "lat": lat, "lon": lon}))
    return envelope([r[3] for r in sorted(rows, key=lambda r: r[:3])[:20]])


class Selection(BaseModel):
    municipio: str = Field(pattern=r"^[0-9]{7}$")
    cnpjs: list[str] = Field(min_length=1, max_length=100)


@app.post("/v1/selecao")
def selection(body: Selection):
    if any(not re.fullmatch(r"[A-Z0-9]{12}[0-9]{2}", item) for item in body.cnpjs):
        raise _erro(400, "ID_INVALIDO", "Confira os CNPJs selecionados.")
    return envelope(listar_empresas(store(), {"municipio": body.municipio, "cnpjs": body.cnpjs, "incluir_sede": True},
                                     pagina=1, limite=100))


def _filtros_empresas(
    h3_r7: str | None,
    h3_r8: str | None,
    municipio: str | None,
    secao: str | None,
    divisao: str | None,
    cnae: str | None,
    porte: str | None,
    mei: bool | None,
    abertura_de: str | None,
    abertura_ate: str | None,
    metodo_geo: str | None,
    incluir_sede: bool,
    q: str | None = None,
    retangulo: tuple[float | None, float | None, float | None, float | None] | None = None,
) -> dict[str, Any]:
    def lista_h3(valor: str | None) -> list[str] | None:
        if not valor:
            return None
        ids = [parte.strip().lower() for parte in valor.split(",") if parte.strip()]
        if len(ids) > 500:
            raise _erro(422, "AREA_GRANDE", "A área tem hexágonos demais para listar empresas. Aproxime.")
        return ids

    celulas_r7 = lista_h3(h3_r7)
    celulas_r8 = lista_h3(h3_r8)
    if not any((celulas_r7, celulas_r8, municipio)):
        raise _erro(400, "FILTRO_OBRIGATORIO", "Informe o hexágono ou o município.")
    if secao and not re.fullmatch(r"[A-U]", secao.upper()):
        raise _erro(400, "FILTRO_INVALIDO", "Seção CNAE inválida.")
    if divisao and not re.fullmatch(r"\d{2}", divisao):
        raise _erro(400, "FILTRO_INVALIDO", "Divisão CNAE inválida.")
    if cnae and not re.fullmatch(r"\d{7}", cnae):
        raise _erro(400, "FILTRO_INVALIDO", "CNAE inválido.")
    if porte and porte not in PORTES:
        raise _erro(400, "FILTRO_INVALIDO", "Porte inválido.")
    if metodo_geo and metodo_geo not in METODOS:
        raise _erro(400, "FILTRO_INVALIDO", "Método de geocodificação inválido.")
    if municipio and not _MUN.match(municipio):
        raise _erro(400, "ID_INVALIDO", "Código de município inválido.")
    for data in (abertura_de, abertura_ate):
        if data and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", data):
            raise _erro(400, "FILTRO_INVALIDO", "Data inválida. Use AAAA-MM-DD.")
        if data:
            try:
                date.fromisoformat(data)
            except ValueError:
                raise _erro(400, "FILTRO_INVALIDO", "Data de abertura inválida.")
    if abertura_de and abertura_ate and abertura_de > abertura_ate:
        raise _erro(400, "FILTRO_INVALIDO", "Confira o intervalo de abertura.")
    q = (q or "").strip()
    if q and not 2 <= len(q) <= 60:
        raise _erro(400, "FILTRO_INVALIDO", "A busca por nome precisa de 2 a 60 caracteres.")
    caixa = None
    if retangulo and any(v is not None for v in retangulo):
        if any(v is None for v in retangulo):
            raise _erro(400, "BBOX_INVALIDO", "Informe os quatro limites do mapa.")
        min_lon, min_lat, max_lon, max_lat = retangulo
        if not (-180 <= min_lon < max_lon <= 180 and -90 <= min_lat < max_lat <= 90):  # type: ignore[operator]
            raise _erro(400, "BBOX_INVALIDO", "Retângulo do mapa inválido.")
        caixa = (min_lon, min_lat, max_lon, max_lat)
    return {
        "retangulo": caixa,
        "q": q or None,
        "h3_r7": celulas_r7,
        "h3_r8": celulas_r8,
        "municipio": municipio,
        "secao": secao.upper() if secao else None,
        "divisao": divisao,
        "cnae": cnae,
        "porte": porte,
        "mei": mei,
        "abertura_de": abertura_de,
        "abertura_ate": abertura_ate,
        "metodo_geo": metodo_geo,
        "incluir_sede": incluir_sede,
    }


@app.get("/v1/estabelecimentos")
def estabelecimentos(
    h3_r7: str | None = None,
    h3_r8: str | None = None,
    municipio: str | None = None,
    secao: str | None = None,
    divisao: str | None = None,
    cnae: str | None = None,
    porte: str | None = None,
    mei: bool | None = None,
    abertura_de: str | None = None,
    abertura_ate: str | None = None,
    metodo_geo: str | None = None,
    incluir_sede: bool = False,
    q: str | None = None,
    ordem: Literal["nome", "recentes"] = "nome",
    pagina: int = Query(1, ge=1, le=1_000_000),
    limite: int = Query(50, ge=1, le=100),
):
    filtros = _filtros_empresas(h3_r7, h3_r8, municipio, secao, divisao, cnae, porte, mei, abertura_de, abertura_ate, metodo_geo, incluir_sede, q)
    return envelope(listar_empresas(store(), filtros, pagina=pagina, limite=limite, ordem=ordem))


@app.get("/v1/estabelecimentos/resumo")
def estabelecimentos_resumo(
    h3_r7: str | None = None,
    h3_r8: str | None = None,
    municipio: str | None = None,
    secao: str | None = None,
    divisao: str | None = None,
    cnae: str | None = None,
    porte: str | None = None,
    mei: bool | None = None,
    abertura_de: str | None = None,
    abertura_ate: str | None = None,
    metodo_geo: str | None = None,
    incluir_sede: bool = False,
    q: str | None = None,
):
    filtros = _filtros_empresas(h3_r7, h3_r8, municipio, secao, divisao, cnae, porte, mei, abertura_de, abertura_ate, metodo_geo, incluir_sede, q)
    return envelope(resumo_empresas(store(), filtros))


@app.get("/v1/estabelecimentos.csv")
def estabelecimentos_csv(
    h3_r7: str | None = None,
    h3_r8: str | None = None,
    municipio: str | None = None,
    secao: str | None = None,
    divisao: str | None = None,
    cnae: str | None = None,
    porte: str | None = None,
    mei: bool | None = None,
    abertura_de: str | None = None,
    abertura_ate: str | None = None,
    metodo_geo: str | None = None,
    incluir_sede: bool = False,
    q: str | None = None,
    ordem: Literal["nome", "recentes"] = "nome",
):
    filtros = _filtros_empresas(h3_r7, h3_r8, municipio, secao, divisao, cnae, porte, mei, abertura_de, abertura_ate, metodo_geo, incluir_sede, q)
    corpo = exportar_csv(store(), filtros, ordem)
    return Response(
        content=corpo,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=estabelecimentos.csv"},
    )


@app.get("/v1/estabelecimentos/pontos")
def estabelecimentos_pontos(
    h3_r7: str | None = None,
    h3_r8: str | None = None,
    municipio: str | None = None,
    secao: str | None = None,
    divisao: str | None = None,
    cnae: str | None = None,
    porte: str | None = None,
    mei: bool | None = None,
    abertura_de: str | None = None,
    abertura_ate: str | None = None,
    metodo_geo: str | None = None,
    q: str | None = None,
    min_lon: float | None = None,
    min_lat: float | None = None,
    max_lon: float | None = None,
    max_lat: float | None = None,
    limite: int = Query(5000, ge=1, le=5000),
):
    filtros = _filtros_empresas(h3_r7, h3_r8, municipio, secao, divisao, cnae, porte, mei, abertura_de, abertura_ate, metodo_geo, False, q, (min_lon, min_lat, max_lon, max_lat))
    return envelope(pontos_empresas(store(), filtros, limite))


@app.get("/v1/densidade")
def densidade(
    resolucao: int = Query(ge=7, le=8),
    h3_r7: str | None = None,
    h3_r8: str | None = None,
    municipio: str | None = None,
    secao: str | None = None,
    divisao: str | None = None,
    cnae: str | None = None,
    porte: str | None = None,
    mei: bool | None = None,
    abertura_de: str | None = None,
    abertura_ate: str | None = None,
    metodo_geo: str | None = None,
    q: str | None = None,
    min_lon: float | None = None,
    min_lat: float | None = None,
    max_lon: float | None = None,
    max_lat: float | None = None,
):
    filtros = _filtros_empresas(h3_r7, h3_r8, municipio, secao, divisao, cnae, porte, mei, abertura_de, abertura_ate, metodo_geo, False, q, (min_lon, min_lat, max_lon, max_lat))
    if not municipio:
        raise _erro(400, "MUNICIPIO", "Escolha uma cidade.")
    from .empresas import densidade_municipal
    return envelope(densidade_municipal(store(), filtros, resolucao))
