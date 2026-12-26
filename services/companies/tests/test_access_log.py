"""Testa que o log de acesso do uvicorn registra apenas a rota sem parâmetros."""

from __future__ import annotations

import json
import logging
import logging.config
from pathlib import Path

from app.access_log import PathOnlyAccessFormatter, strip_query

RAIZ = Path(__file__).resolve().parents[1]


def test_strip_query_remove_parametros_e_preserva_rota():
    assert strip_query("/v1/estabelecimentos?q=Padaria+Central&municipio=3550308") == "/v1/estabelecimentos"
    assert strip_query("/v1/busca?q=Sao+Paulo#top") == "/v1/busca"
    assert strip_query("/health") == "/health"


def test_formatter_uvicorn_omite_parametros_e_mantem_metodo_rota_status():
    cfg = json.loads((RAIZ / "app" / "uvicorn_log_config.json").read_text(encoding="utf-8"))
    logging.config.dictConfig(cfg)
    fmt = logging.getLogger("uvicorn.access").handlers[0].formatter
    assert isinstance(fmt, PathOnlyAccessFormatter)

    rec = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "%s %s HTTP/%s" %d',
        args=("10.0.0.2:41235", "GET", "/v1/estabelecimentos?q=Padaria%20Central+Ltda&municipio=3550308", "1.1", 200),
        exc_info=None,
    )
    linha = fmt.format(rec)
    assert "GET /v1/estabelecimentos HTTP/1.1" in linha
    assert "200" in linha
    assert "Padaria" not in linha
    assert "3550308" not in linha
    assert "q=" not in linha


def test_entrypoint_passa_log_config_ao_uvicorn():
    sh = (RAIZ / "entrypoint.sh").read_text(encoding="utf-8")
    linhas_uvicorn = [l for l in sh.splitlines() if "uvicorn " in l]
    assert len(linhas_uvicorn) >= 1
    for linha in linhas_uvicorn:
        assert "--log-config app/uvicorn_log_config.json" in linha
