"""Formatter de log de acesso do uvicorn que registra apenas a rota, sem parâmetros de consulta."""

from __future__ import annotations

import copy
import logging
from uvicorn.logging import AccessFormatter


def strip_query(full_path: str) -> str:
    """Remove query string e fragmento de um caminho HTTP."""
    return full_path.split("?", 1)[0].split("#", 1)[0]


class PathOnlyAccessFormatter(AccessFormatter):
    """Preserva método, rota, versão HTTP e status, omitindo parâmetros da URL."""

    def formatMessage(self, record: logging.LogRecord) -> str:
        rec = copy.copy(record)
        args = rec.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str):
            rec.args = (args[0], args[1], strip_query(args[2]), *args[3:])
        return super().formatMessage(rec)
