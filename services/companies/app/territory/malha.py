"""Malhas leves para o mapa: simplifica anéis e recorta por UF.

O GeoJSON cheio de municípios tem ~12 MB. A abertura do mapa pede só a UF
em detalhe baixo (dezenas de KB). Municípios entram por UF, já simplificados.
"""

from __future__ import annotations

import json
from pathlib import Path

TOLERANCIA = {"baixo": 0.08, "medio": 0.012, "cheio": 0.0}
CASAS = {"baixo": 2, "medio": 3, "cheio": 5}
_POPS: dict[str, dict[str, dict[str, float]]] = {}


def _cache_pop(data_dir: Path) -> dict[str, dict[str, float]]:
    chave = str(data_dir.resolve())
    pronto = _POPS.get(chave)
    if pronto is not None:
        return pronto
    import duckdb

    mun: dict[str, float] = {}
    ufs: dict[str, float] = {}
    con = duckdb.connect()
    try:
        mun_path = data_dir / "perfil_municipio.parquet"
        uf_path = data_dir / "perfil_uf.parquet"
        if mun_path.exists():
            consulta = mun_path.as_posix().replace("'", "''")
            for codigo, pop in con.execute(
                f"SELECT lpad(replace(cod_municipio_ibge::VARCHAR, '.0', ''), 7, '0'), pop_censo2022 FROM read_parquet('{consulta}')"
            ).fetchall():
                if pop is not None:
                    mun[str(codigo)] = float(pop)
        if uf_path.exists():
            consulta = uf_path.as_posix().replace("'", "''")
            for sigla, pop in con.execute(
                f"SELECT sigla_uf, pop_censo2022 FROM read_parquet('{consulta}')"
            ).fetchall():
                if pop is not None and sigla is not None:
                    ufs[str(sigla)] = float(pop)
    finally:
        con.close()
    pacote = {"municipio": mun, "uf": ufs}
    _POPS[chave] = pacote
    return pacote


def malha_bytes(data_dir: Path, camada: str, uf: str | None, detalhe: str) -> bytes:
    if camada not in {"uf", "municipios"}:
        raise ValueError(camada)
    if detalhe not in TOLERANCIA:
        raise ValueError(detalhe)
    origem = data_dir / ("malha_uf_2025.geojson" if camada == "uf" else "malha_municipios_2025.geojson")
    if not origem.exists():
        raise FileNotFoundError(origem)
    if detalhe == "cheio" and not uf:
        return origem.read_bytes()

    chave = f"{camada}-{(uf or 'tudo')}-{detalhe}-pop.geojson"
    cache = data_dir / "cache" / chave
    if cache.exists() and cache.stat().st_mtime >= origem.stat().st_mtime:
        return cache.read_bytes()

    colecao = json.loads(origem.read_text(encoding="utf-8"))
    tolerancia = TOLERANCIA[detalhe]
    casas = CASAS[detalhe]
    pops = _cache_pop(data_dir)
    saida = []
    for feature in colecao.get("features") or []:
        props = feature.get("properties") or {}
        sigla = str(props.get("sigla_uf") or "")
        if uf and sigla != uf:
            continue
        geometry = feature.get("geometry") or {}
        coordenadas = geometry.get("coordinates")
        if coordenadas is None:
            continue
        if detalhe != "cheio":
            coordenadas = _simplificar(coordenadas, tolerancia, casas)
        saida.append(
            {
                "type": "Feature",
                "properties": _propriedades(props, casas, pops),
                "geometry": {"type": geometry.get("type") or "Polygon", "coordinates": coordenadas},
            }
        )
    bruto = json.dumps({"type": "FeatureCollection", "features": saida}, ensure_ascii=False, separators=(",", ":")).encode()
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_bytes(bruto)
    return bruto


def _propriedades(props: dict, casas: int, pops: dict[str, dict[str, float]]) -> dict:
    saida = {}
    for chave in ("cod_uf", "sigla_uf", "cod_municipio_ibge", "nome_municipio"):
        if props.get(chave) is not None:
            saida[chave] = props[chave]
    for chave in ("lon_ponto_interno", "lat_ponto_interno"):
        valor = props.get(chave)
        if isinstance(valor, (int, float)):
            saida[chave] = round(float(valor), casas)
    codigo = saida.get("cod_municipio_ibge")
    sigla = saida.get("sigla_uf")
    pop = None
    if codigo is not None:
        pop = pops["municipio"].get(str(codigo).replace(".0", "").zfill(7))
    elif sigla is not None:
        pop = pops["uf"].get(str(sigla))
    if pop is not None:
        saida["pop"] = int(pop)
    return saida


def _simplificar(coords, tolerancia: float, casas: int):
    if not coords:
        return coords
    if isinstance(coords[0][0], (int, float)):
        pontos = [[round(float(p[0]), casas), round(float(p[1]), casas)] for p in coords]
        return _douglas(pontos, tolerancia)
    return [_simplificar(parte, tolerancia, casas) for parte in coords]


def _aberto(pontos: list[list[float]], tolerancia: float) -> list[list[float]]:
    if len(pontos) < 3 or tolerancia <= 0:
        return pontos
    manter = {0, len(pontos) - 1}

    def visitar(inicio: int, fim: int) -> None:
        if fim <= inicio + 1:
            return
        ax, ay = pontos[inicio]
        bx, by = pontos[fim]
        dx, dy = bx - ax, by - ay
        den = (dx * dx + dy * dy) ** 0.5
        if den < 1e-12:
            return
        maior, indice = 0.0, -1
        for k in range(inicio + 1, fim):
            px, py = pontos[k]
            dist = abs(dy * px - dx * py + bx * ay - by * ax) / den
            if dist > maior:
                maior, indice = dist, k
        if maior > tolerancia and indice != -1:
            visitar(inicio, indice)
            manter.add(indice)
            visitar(indice, fim)

    visitar(0, len(pontos) - 1)
    return [pontos[i] for i in sorted(manter)]


def _douglas(pontos: list[list[float]], tolerancia: float) -> list[list[float]]:
    """Simplifica um anel. O primeiro e o último ponto do anel fechado são vizinhos,
    então a corda única entre eles apaga o polígono. O anel é partido no ponto mais distante.
    """
    if len(pontos) < 5 or tolerancia <= 0:
        return pontos
    fechado = pontos[0] == pontos[-1]
    nucleo = pontos[:-1] if fechado else list(pontos)
    dedup = [nucleo[0]]
    for ponto in nucleo[1:]:
        if ponto != dedup[-1]:
            dedup.append(ponto)
    if len(dedup) >= 2 and dedup[0] == dedup[-1]:
        dedup.pop()
    if len(dedup) < 4:
        return pontos
    longe = max(range(1, len(dedup)), key=lambda i: (dedup[i][0] - dedup[0][0]) ** 2 + (dedup[i][1] - dedup[0][1]) ** 2)
    ida = _aberto(dedup[: longe + 1], tolerancia)
    volta = _aberto(dedup[longe:] + [dedup[0]], tolerancia)
    saida = ida[:-1] + volta
    if saida[0] != saida[-1]:
        saida.append(saida[0])
    if len(saida) < 4:
        return pontos
    return saida
