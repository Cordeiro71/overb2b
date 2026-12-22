"""API HTTP do Radar BR. Somente leitura, consultas parametrizadas, CORS explícito."""

from __future__ import annotations

import h3
import base64
import csv
import io
import json
import logging
import os
import re
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from starlette.middleware.gzip import GZipMiddleware

from .area import agregar_celulas, anel_circulo, celulas_do_anel
from .setor import grade as grade_setor
from .setor import opcoes as opcoes_setor
from .serie import crescimento as crescimento_serie
from .serie import indicadores as indicadores_serie
from .serie import mapa_ano, serie_lugar
from .geocode import geocodificar
from ..datapack import RELEASE
from .malha import malha_bytes
from .rotulos import NIVEL_ROTULO
from .store import Store, abrir_store, envelope

logger = logging.getLogger("radar.api")

_INDICADOR = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,80}$")
_UF = re.compile(r"^[A-Z]{2}$")
_MUN = re.compile(r"^\d{7}$")
_H3 = re.compile(r"^[0-9a-f]{15}$")


def _sem_nan(valor: Any) -> Any:
    if isinstance(valor, float):
        return valor if valor == valor and valor not in (float("inf"), float("-inf")) else None
    if isinstance(valor, dict):
        return {k: _sem_nan(v) for k, v in valor.items()}
    if isinstance(valor, (list, tuple)):
        return [_sem_nan(v) for v in valor]
    return valor


class RespostaJSON(JSONResponse):
    """JSON estrito. Um número ausente que chegue como NaN (NULL lido por DataFrame) sai como null em vez de derrubar
    a resposta com erro 500. A limpeza só roda quando a serialização normal falha."""

    def render(self, content: Any) -> bytes:
        try:
            return json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
        except ValueError:
            return json.dumps(_sem_nan(content), ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.store = None
    app.state.motivo = None
    try:
        app.state.store = abrir_store()
    except Exception as exc:
        # Sem os dados no volume e sem token para baixar, não adianta reiniciar em laço: o serviço fica de pé,
        # avisa pelo /health e a API do OverB2B mantém o módulo desligado. Com token, o erro derruba o serviço
        # para ele tentar de novo (rede caiu no meio do download, por exemplo).
        if os.environ.get("DATAPACK_GITHUB_TOKEN", "").strip():
            raise
        app.state.motivo = "sem_dados"
        logger.warning("Dados de mercado ausentes e DATAPACK_GITHUB_TOKEN não definido: módulo desligado. Detalhe: %s", exc)
    yield
    if app.state.store is not None:
        app.state.store.close()


app = FastAPI(
    title="OverB2B Mercado",
    version="0.1.0",
    description="Agregados territoriais do datapack br-dados. Sem pessoa física, sem dado eleitoral.",
    lifespan=lifespan,
    default_response_class=RespostaJSON,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

app.add_middleware(GZipMiddleware, minimum_size=800)
origens = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
if origens:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origens,
        allow_credentials=False,
        allow_methods=["GET", "HEAD", "POST", "OPTIONS"],
        allow_headers=["Accept", "Content-Type"],
    )


def store() -> Store:
    if app.state.store is None:
        raise HTTPException(status_code=503, detail={"codigo": "SEM_DADOS", "mensagem": "Os dados de mercado não estão instalados."})
    return app.state.store


def _erro(status: int, codigo: str, mensagem: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"codigo": codigo, "mensagem": mensagem})


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException):
    if isinstance(exc.detail, dict) and "codigo" in exc.detail:
        corpo = {"erro": exc.detail}
    else:
        corpo = {"erro": {"codigo": "ERRO", "mensagem": str(exc.detail)}}
    return JSONResponse(status_code=exc.status_code, content=corpo)


@app.exception_handler(RequestValidationError)
async def validation_handler(_request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "erro": {
                "codigo": "PARAMETRO_INVALIDO",
                "mensagem": "Parâmetro inválido.",
                "detalhe": exc.errors(),
            }
        },
    )


def _checar_indicador(nome: str) -> str:
    if not _INDICADOR.match(nome):
        raise _erro(400, "INDICADOR_INVALIDO", "Nome de indicador inválido.")
    return nome


def _checar_uf(uf: str | None) -> str | None:
    if uf is None or uf == "":
        return None
    uf = uf.strip().upper()
    if not _UF.match(uf):
        raise _erro(400, "UF_INVALIDA", "UF deve ter duas letras.")
    return uf


def _meta_publica(meta) -> dict[str, Any]:
    pub = meta.publico()
    pub.pop("mapa", None)
    return pub


@app.get("/health")
def health():
    if app.state.store is None:
        return {"status": "sem_dados", "release": None, "indicadores": 0}
    return {
        "status": "ok",
        "release": RELEASE,
        "indicadores": len(store().catalogo),
    }


@app.get("/v1/meta/indicadores")
def meta_indicadores(
    nivel: Literal["uf", "municipio", "h3r7", "h3r8"] | None = None,
    tema: str | None = None,
    q: str | None = None,
    somente_mapa: bool = False,
):
    data = store().listar_indicadores(nivel=nivel, tema=tema, q=q, somente_mapa=somente_mapa)
    temas = sorted({item["tema"] for item in data})
    return envelope(data, extra={"temas": temas, "total": len(data)})


@app.get("/v1/meta/ufs")
def meta_ufs():
    return envelope(store().ufs())


@app.get("/v1/area/celulas")
def area_celulas(ids: str = Query(min_length=15, max_length=7999)):
    """Reconstitui uma seleção salva no endereço, inclusive após trocar de aba."""
    cells = list(dict.fromkeys(ids.split(",")))
    level = cells[0][1:2]
    if level not in ("7", "8") or len(cells) > 500 or any(
        not re.fullmatch(r"8" + level + r"[0-9a-f]{13}", cell) or not h3.is_valid_cell(cell)
        for cell in cells
    ):
        raise _erro(400, "CELULAS_INVALIDAS", "Confira a seleção da área.")
    return envelope(agregar_celulas(store(), "h3r" + level, cells))


@app.post("/v1/area/totais")
async def area_totais(request: Request):
    try:
        corpo = await request.json()
    except Exception:
        raise _erro(400, "GEOMETRIA_INVALIDA", "Envie um polígono ou um círculo em JSON.") from None
    # The count takes seconds on a large area. In the event loop it would stop every other request.
    return await run_in_threadpool(_area_totais, corpo)


def _area_totais(corpo):
    if not isinstance(corpo, dict):
        raise _erro(400, "GEOMETRIA_INVALIDA", "Corpo inválido.")
    nivel = corpo.get("nivel")
    if nivel not in ("h3r7", "h3r8"):
        raise _erro(400, "NIVEL_INVALIDO", "Use h3r7 ou h3r8.")
    anel = corpo.get("anel")
    circulo = corpo.get("circulo")
    try:
        if isinstance(circulo, dict):
            lon = float(circulo["lon"])
            lat = float(circulo["lat"])
            raio = float(circulo["raio_m"])
            if not (-180 <= lon <= 180 and -90 <= lat <= 90) or not (50 <= raio <= 80_000):
                raise ValueError("geometria")
            anel = anel_circulo(lon, lat, raio)
        if not isinstance(anel, list):
            raise ValueError("geometria")
        celulas = celulas_do_anel(anel, 7 if nivel == "h3r7" else 8)
        data = agregar_celulas(store(), nivel, celulas)
        data["ids"] = celulas if len(celulas) <= 500 else []
    except (TypeError, KeyError, ValueError) as exc:
        codigo = str(exc)
        if codigo == "area_grande":
            raise _erro(422, "AREA_GRANDE", "A área tem células demais. Desenhe um recorte menor.") from None
        raise _erro(400, "GEOMETRIA_INVALIDA", "Polígono ou círculo inválido.") from None
    return envelope(data)


@app.get("/v1/serie/indicadores")
def serie_indicadores(nivel: Literal["municipio", "uf"] = "municipio"):
    return envelope(indicadores_serie(store(), nivel))


@app.get("/v1/serie/lugar/{codigo}")
def serie_de_lugar(codigo: str, indicador: str):
    if not _MUN.match(codigo):
        raise _erro(400, "ID_INVALIDO", "Código de município inválido.")
    indicador = _checar_indicador(indicador)
    return envelope(serie_lugar(store(), codigo, indicador))


@app.get("/v1/serie/mapa")
def serie_mapa(nivel: Literal["municipio", "uf"], indicador: str, ano: int = Query(ge=2022, le=2100)):
    indicador = _checar_indicador(indicador)
    return envelope(mapa_ano(store(), nivel, indicador, ano))


@app.get("/v1/serie/crescimento")
def serie_crescimento(
    nivel: Literal["municipio", "uf"],
    indicador: str,
    ano_a: int = Query(ge=2022, le=2100),
    ano_b: int = Query(ge=2022, le=2100),
    uf: str | None = None,
    limite: int = Query(20, ge=1, le=1000),
):
    indicador = _checar_indicador(indicador)
    uf = _checar_uf(uf)
    if ano_a == ano_b:
        raise _erro(400, "ANOS_IGUAIS", "Escolha dois anos diferentes.")
    return envelope(crescimento_serie(store(), nivel, indicador, ano_a, ano_b, uf, limite))


@app.get("/v1/setor/opcoes")
def setor_opcoes(resolucao: Literal["h3r7", "h3r8"] = "h3r7"):
    return envelope(opcoes_setor(store(), resolucao))


@app.get("/v1/setor/grade")
def setor_grade(
    resolucao: Literal["h3r7", "h3r8"] = "h3r7",
    nivel: Literal["total", "secao", "divisao"] = "secao",
    codigo: str = "G",
    celulas: str | None = None,
    min_lon: float | None = None,
    min_lat: float | None = None,
    max_lon: float | None = None,
    max_lat: float | None = None,
    ano: int | None = Query(None, ge=2022, le=2026),
    metrica: Literal["contagem", "densidade"] = "contagem",
):
    if nivel == "secao" and not re.fullmatch(r"[A-U]", codigo.upper()):
        raise _erro(400, "FILTRO_INVALIDO", "Seção CNAE inválida.")
    if nivel == "divisao" and not re.fullmatch(r"\d{2}", codigo):
        raise _erro(400, "FILTRO_INVALIDO", "Divisão CNAE inválida.")
    if nivel == "total":
        codigo = "TOTAL"
    ids = [parte.strip().lower() for parte in (celulas or "").split(",") if parte.strip()] or None
    if ids and len(ids) > 20000:
        raise _erro(422, "AREA_GRANDE", "Hexágonos demais para o setor.")
    try:
        data = grade_setor(
            store(),
            resolucao=resolucao,
            nivel=nivel,
            codigo=codigo.upper() if nivel == "secao" else codigo,
            celulas=ids,
            min_lon=min_lon,
            min_lat=min_lat,
            max_lon=max_lon,
            max_lat=max_lat,
            ano=ano,
        )
    except ValueError:
        raise _erro(400, "ANO_INVALIDO", "Ano fora de 2022–2026.") from None
    if metrica == "densidade":
        data["valores"] = data["densidade"]
    return envelope(data)


@app.get("/v1/geocode")
def geocode(q: str = Query(min_length=3, max_length=120)):
    try:
        data = geocodificar(q)
    except ValueError as exc:
        if str(exc) == "limite":
            raise _erro(429, "MUITAS_BUSCAS", "Muitas buscas de endereço. Espere um minuto.") from None
        raise _erro(400, "BUSCA_INVALIDA", "Digite pelo menos 3 caracteres.") from None
    except Exception:
        logger.warning("Geocodificação indisponível")
        raise _erro(502, "GEOCODE_INDISPONIVEL", "A busca de endereço não respondeu.") from None
    return envelope(data)


@app.get("/v1/mediana")
def mediana(
    nivel: Literal["uf", "municipio", "h3r7", "h3r8"],
    indicador: str,
    uf: str | None = None,
):
    indicador = _checar_indicador(indicador)
    uf = _checar_uf(uf)
    try:
        data = store().mediana(nivel, indicador, uf)
    except KeyError:
        raise _erro(404, "INDICADOR_INVALIDO", "Indicador indisponível neste nível.") from None
    return envelope(data)


@app.get("/v1/busca")
def busca(q: str = Query(min_length=2, max_length=80), limite: int = Query(12, ge=1, le=30)):
    return envelope(store().buscar(q, limite))


@app.get("/v1/valores")
def valores(
    nivel: Literal["uf", "municipio", "h3r7", "h3r8"],
    indicador: str,
    normalizar: Literal["total", "por_km2", "per_capita"] = "total",
    uf: str | None = None,
    min_lon: float | None = None,
    min_lat: float | None = None,
    max_lon: float | None = None,
    max_lat: float | None = None,
    limite: int | None = Query(None, ge=1, le=80000),
    formato: Literal["json", "arrow"] = "json",
):
    indicador = _checar_indicador(indicador)
    uf = _checar_uf(uf)
    bbox = None
    if None not in (min_lon, min_lat, max_lon, max_lat):
        assert min_lon is not None and min_lat is not None and max_lon is not None and max_lat is not None
        if not (-180 <= min_lon < max_lon <= 180 and -90 <= min_lat < max_lat <= 90):
            raise _erro(400, "BBOX_INVALIDO", "Retângulo do mapa inválido.")
        bbox = (min_lon, min_lat, max_lon, max_lat)
    elif any(v is not None for v in (min_lon, min_lat, max_lon, max_lat)):
        raise _erro(400, "BBOX_INVALIDO", "Informe os quatro limites do mapa.")
    try:
        pacote = store().valores(
            nivel=nivel,
            indicador=indicador,
            normalizar=normalizar,
            uf=uf,
            bbox=bbox,
            limite=limite,
        )
    except KeyError:
        raise _erro(404, "INDICADOR_INVALIDO", "Indicador indisponível neste nível.") from None
    except ValueError as exc:
        codigo = str(exc)
        if codigo == "bbox":
            raise _erro(422, "ZOOM_INSUFICIENTE", "Aproxime o mapa para carregar os hexágonos.") from None
        if codigo == "bbox_grande":
            raise _erro(
                422,
                "ZOOM_INSUFICIENTE",
                "A área visível é grande demais para os hexágonos. Aproxime o mapa.",
            ) from None
        raise _erro(
            422,
            "NORMALIZACAO_INVALIDA",
            "Essa normalização não se aplica a este indicador (taxa, índice ou já é per capita / por km²).",
        ) from None
    meta = pacote["meta_ind"]
    extra = {
        "nivel": nivel,
        "nivel_rotulo": NIVEL_ROTULO[nivel],
        "normalizar": normalizar,
        "truncado": pacote["truncado"],
        "n": len(pacote["ids"]),
        "indicadores": {indicador: _meta_publica(meta)},
    }
    if formato == "arrow":
        bruto = store().valores_arrow(pacote)
        meta_json = json.dumps(_meta_publica(meta), ensure_ascii=False).encode()
        return Response(
            content=bruto,
            media_type="application/vnd.apache.arrow.file",
            headers={
                "Cache-Control": "public, max-age=600",
                "X-Radar-Release": RELEASE,
                "X-Radar-Meta": base64.b64encode(meta_json).decode(),
            },
        )
    return JSONResponse(
        envelope(
            {
                "ids": pacote["ids"],
                "valores": pacote["valores"],
                "rotulos": pacote["rotulos"],
                "siglas": pacote["siglas"],
            },
            extra=extra,
        ),
        headers={"Cache-Control": "public, max-age=600"},
    )


@app.get("/v1/ranking")
def ranking(
    nivel: Literal["uf", "municipio", "h3r7", "h3r8"],
    indicador: str,
    normalizar: Literal["total", "por_km2", "per_capita"] = "total",
    uf: str | None = None,
    pop_min: float | None = Query(None, ge=0),
    pop_max: float | None = Query(None, ge=0),
    ordem: Literal["asc", "desc"] = "desc",
    limite: int = Query(100, ge=1, le=20000),
    formato: Literal["json", "csv"] = "json",
):
    indicador = _checar_indicador(indicador)
    uf = _checar_uf(uf)
    if formato == "json":
        limite = min(limite, 500)
    try:
        linhas, meta = store().ranking(
            nivel=nivel,
            indicador=indicador,
            normalizar=normalizar,
            uf=uf,
            pop_min=pop_min,
            pop_max=pop_max,
            ordem=ordem,
            limite=limite,
        )
    except KeyError:
        raise _erro(404, "INDICADOR_INVALIDO", "Indicador indisponível neste nível.") from None
    except ValueError:
        raise _erro(
            422,
            "NORMALIZACAO_INVALIDA",
            "Essa normalização não se aplica a este indicador.",
        ) from None
    if formato == "csv":
        return Response(
            content=_csv(linhas, meta, normalizar),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="ranking-{nivel}-{indicador}.csv"'},
        )
    return envelope(
        linhas,
        extra={
            "nivel": nivel,
            "nivel_rotulo": NIVEL_ROTULO[nivel],
            "normalizar": normalizar,
            "indicadores": {indicador: _meta_publica(meta)},
        },
    )


def _csv_num(valor: float | None) -> str:
    if valor is None:
        return ""
    texto = f"{valor:.6f}".rstrip("0").rstrip(".")
    return texto.replace(".", ",")


def _csv(linhas: list[dict[str, Any]], meta, normalizar: str) -> str:
    pub = meta.publico()
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=";", lineterminator="\n")
    writer.writerow(
        [
            "posicao",
            "id",
            "nome",
            "sigla_uf",
            "indicador",
            "valor",
            "unidade",
            "periodo",
            "normalizacao",
            "percentil_br",
            "populacao",
            "area_km2",
            "fonte",
            "ano_ref",
            "selo",
            "release",
        ]
    )
    for linha in linhas:
        writer.writerow(
            [
                linha["posicao"],
                linha["id"],
                linha["nome"] or "",
                linha["sigla_uf"] or "",
                pub["rotulo"],
                _csv_num(linha["valor"]),
                pub["unidade"],
                pub.get("periodo") or "",
                normalizar,
                _csv_num(linha["percentil_br"]),
                _csv_num(linha["pop"]),
                _csv_num(linha["area_km2"]),
                meta.fonte,
                meta.ano_ref,
                meta.selo_texto,
                RELEASE,
            ]
        )
    return "\ufeff" + buf.getvalue()


@app.get("/v1/lugar/{nivel}/{id}")
def lugar(nivel: Literal["uf", "municipio", "h3r7", "h3r8"], id: str):
    st = store()
    if nivel == "municipio":
        if not _MUN.match(id):
            raise _erro(400, "ID_INVALIDO", "Código de município IBGE tem 7 dígitos.")
        data = st.lugar_municipio(id)
    elif nivel == "uf":
        sigla = id.strip().upper()
        if not _UF.match(sigla):
            raise _erro(400, "ID_INVALIDO", "UF deve ter duas letras.")
        data = st.lugar_uf(sigla)
    else:
        cell = id.strip().lower()
        if not _H3.match(cell):
            raise _erro(400, "ID_INVALIDO", "cell_id H3 inválido.")
        data = st.lugar_h3(nivel, cell)
    if data is None:
        raise _erro(404, "NAO_ENCONTRADO", "Lugar não encontrado no datapack.")
    return envelope(data)


@app.get("/v1/geo/{camada}")
def geo(
    camada: Literal["uf", "municipios"],
    uf: str | None = None,
    detalhe: Literal["baixo", "medio", "cheio"] = "cheio",
):
    uf = _checar_uf(uf)
    if camada == "municipios" and detalhe != "cheio" and not uf:
        raise _erro(400, "UF_OBRIGATORIA", "Informe a UF para a malha municipal simplificada.")
    try:
        bruto = malha_bytes(store().data_dir, camada, uf, detalhe)
    except FileNotFoundError:
        raise _erro(404, "GEOMETRIA_AUSENTE", "Malha não está no volume.") from None
    except ValueError:
        raise _erro(400, "PARAMETRO_INVALIDO", "Camada ou detalhe inválido.") from None
    return Response(
        content=bruto,
        media_type="application/geo+json",
        headers={"Cache-Control": "public, max-age=86400"},
    )
