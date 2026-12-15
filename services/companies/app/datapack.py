"""Baixa o datapack da GitHub Release, confere SHA-256 e reaproveita o volume."""

from __future__ import annotations

import hashlib
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

OBRIGATORIOS = ("perfil_municipio.parquet",)
TAG_V2 = "datapack-v2"
SHA_V2 = "SHA256SUMS"
OBRIGATORIOS_V2 = ("estabelecimentos.parquet", "setor_h3r7.parquet")

RELEASE = "2026-11-20"
VERSAO = "datapack-v1"

# Arquivos que a API precisa. O SHA oficial lista também CSV, schema e o markdown.
TERRITORIO = (
    "indicador_catalogo.parquet",
    "perfil_uf.parquet",
    "perfil_municipio.parquet",
    "perfil_grade_h3r7.parquet",
    "perfil_grade_h3r8.parquet",
    "malha_uf_2025.geojson",
    "malha_municipios_2025.geojson",
)

TERRITORIO_V2 = (
    "serie_municipio.parquet",
    "serie_uf.parquet",
    "setor_h3r7.parquet",
    "setor_h3r8.parquet",
    "indicador_catalogo.parquet",
    "DATAPACK_V2.md",
)


def sha256_arquivo(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def ler_manifesto(texto: str) -> dict[str, str]:
    manifesto: dict[str, str] = {}
    for linha in texto.splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("#"):
            continue
        partes = linha.split()
        if len(partes) < 2:
            continue
        manifesto[partes[-1].lstrip("*")] = partes[0].lower()
    return manifesto


def _request(url: str, token: str, accept: str) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": accept,
            "User-Agent": "overb2b-empresas",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    req.add_unredirected_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def _baixar_asset(url: str, token: str, destino: Path) -> None:
    destino.parent.mkdir(parents=True, exist_ok=True)
    tmp = destino.with_suffix(destino.suffix + ".partial")
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/octet-stream",
            "User-Agent": "overb2b-empresas",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    req.add_unredirected_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=600) as resp, tmp.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
    tmp.replace(destino)


def garantir_datapack(data_dir: Path, *, token: str, tag: str, repo: str) -> Path:
    """Garante os arquivos no volume. Não baixa de novo o que já confere o SHA-256."""

    data_dir.mkdir(parents=True, exist_ok=True)
    lock_path = data_dir / ".download.lock"
    lock_path.touch(exist_ok=True)
    import fcntl

    with lock_path.open("a+") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            _garantir_conjunto(
                data_dir,
                token=token,
                tag=tag,
                repo=repo,
                obrigatorios=OBRIGATORIOS,
                sha_nome="datapack.sha256",
            )
            tag_v2 = os.environ.get("DATAPACK_TAG_V2", TAG_V2).strip() or TAG_V2
            _garantir_conjunto(
                data_dir,
                token=token,
                tag=tag_v2,
                repo=repo,
                obrigatorios=OBRIGATORIOS_V2,
                sha_nome=SHA_V2,
            )
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
    return data_dir


def garantir_territorio(data_dir: Path, *, token: str, tag: str, repo: str) -> Path:
    """Garante os arquivos no volume. Não baixa de novo o que já confere o SHA-256."""

    data_dir.mkdir(parents=True, exist_ok=True)
    lock_path = data_dir / ".download.lock"
    lock_path.touch(exist_ok=True)
    import fcntl

    with lock_path.open("a+") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            # O catálogo do v2 substitui o do v1 e tem o mesmo nome: quem confere o arquivo é o manifesto do v2.
            # Conferir pelo do v1 fazia todo início baixar o catálogo duas vezes, ou falhar sem token.
            _garantir_conjunto(
                data_dir,
                token=token,
                tag=tag,
                repo=repo,
                obrigatorios=tuple(n for n in TERRITORIO if n not in TERRITORIO_V2),
                sha_nome="datapack.sha256",
            )
            tag_v2 = os.environ.get("DATAPACK_TAG_V2", TAG_V2).strip() or TAG_V2
            _garantir_conjunto(
                data_dir,
                token=token,
                tag=tag_v2,
                repo=repo,
                obrigatorios=TERRITORIO_V2,
                sha_nome=SHA_V2,
            )
            _garantir_curadoria(data_dir, token=token, tag=tag_v2, repo=repo)
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
    return data_dir


def _assets_da_release(repo: str, tag: str, token: str) -> dict[str, str]:
    url = f"https://api.github.com/repos/{repo}/releases/tags/{tag}"
    try:
        bruto = _request(url, token, "application/vnd.github+json")
    except urllib.error.HTTPError as exc:
        raise RuntimeError(
            f"Não foi possível ler a release {tag} de {repo} (HTTP {exc.code}). "
            "Confira DATAPACK_GITHUB_TOKEN e DATAPACK_TAG."
        ) from exc
    payload = json.loads(bruto.decode("utf-8"))
    assets = {}
    for asset in payload.get("assets") or []:
        nome = asset.get("name")
        api_url = asset.get("url")
        if nome and api_url:
            assets[nome] = api_url
    if not assets:
        raise RuntimeError(f"A release {tag} não tem assets.")
    return assets


def _garantir_conjunto(
    data_dir: Path,
    *,
    token: str,
    tag: str,
    repo: str,
    obrigatorios: tuple[str, ...],
    sha_nome: str,
) -> None:
    sha_path = data_dir / sha_nome
    assets: dict[str, str] | None = None

    def precisa_rede(nome: str, esperado: str | None) -> bool:
        path = data_dir / nome
        if not path.exists() or path.stat().st_size == 0:
            return True
        if esperado is None:
            return False
        return sha256_arquivo(path) != esperado

    manifesto: dict[str, str] = {}
    if sha_path.exists():
        manifesto = ler_manifesto(sha_path.read_text(encoding="utf-8"))

    faltando = []
    for nome in (sha_nome, *obrigatorios):
        esperado = manifesto.get(nome) if nome != sha_nome else None
        if precisa_rede(nome, esperado):
            faltando.append(nome)

    if not faltando:
        _conferir_obrigatorios(data_dir, manifesto, obrigatorios, sha_nome)
        return

    if not token:
        presentes = [n for n in faltando if not (data_dir / n).exists()]
        if presentes:
            raise RuntimeError(
                "Datapack incompleto em "
                f"{data_dir} ({', '.join(presentes)}). "
                "Defina DATAPACK_GITHUB_TOKEN para baixar a release, "
                "ou copie os arquivos para o volume."
            )
        # Há arquivo, mas o hash não confere e não há token para substituir.
        raise RuntimeError(
            "SHA-256 não confere e não há DATAPACK_GITHUB_TOKEN para baixar de novo: "
            + ", ".join(faltando)
        )

    assets = _assets_da_release(repo, tag, token)
    if sha_nome not in assets:
        raise RuntimeError(f"A release {tag} não inclui {sha_nome}.")

    if precisa_rede(sha_nome, None) or any(n != sha_nome and precisa_rede(n, None) for n in faltando):
        _baixar_asset(assets[sha_nome], token, sha_path)
        manifesto = ler_manifesto(sha_path.read_text(encoding="utf-8"))

    for nome in obrigatorios:
        esperado = manifesto.get(nome)
        if not esperado:
            raise RuntimeError(f"{nome} não está em {sha_nome}.")
        path = data_dir / nome
        if path.exists() and sha256_arquivo(path) == esperado:
            continue
        if nome not in assets:
            raise RuntimeError(f"A release {tag} não tem o asset {nome}.")
        _baixar_asset(assets[nome], token, path)
        obtido = sha256_arquivo(path)
        if obtido != esperado:
            path.unlink(missing_ok=True)
            raise RuntimeError(
                f"SHA-256 de {nome} não confere depois do download "
                f"(esperado {esperado}, obtido {obtido})."
            )
        os.chmod(path, 0o644)

    _conferir_obrigatorios(data_dir, manifesto, obrigatorios, sha_nome)


def _conferir_obrigatorios(data_dir: Path, manifesto: dict[str, str], obrigatorios: tuple[str, ...] = OBRIGATORIOS, sha_nome: str = "datapack.sha256") -> None:
    for nome in obrigatorios:
        path = data_dir / nome
        esperado = manifesto.get(nome)
        if not path.exists():
            raise RuntimeError(f"Arquivo ausente: {path}")
        if not esperado:
            raise RuntimeError(f"{nome} sem hash em {sha_nome}")
        obtido = sha256_arquivo(path)
        if obtido != esperado:
            raise RuntimeError(f"SHA-256 de {nome} não confere com {sha_nome}.")


CURADORIA = "rotulos_curados.csv"
MANIFESTO_CURADORIA = "rotulos_curados.manifest"
# O arquivo publicado tem ~529 KB. Abaixo disso é download truncado.
TAMANHO_MINIMO_CURADORIA = 400_000


def _manifesto_local_confere(path: Path, manifesto: Path) -> bool:
    if not path.exists() or not manifesto.exists() or path.stat().st_size == 0:
        return False
    partes = manifesto.read_text(encoding="utf-8").split()
    if len(partes) < 2:
        return False
    try:
        tamanho = int(partes[1])
    except ValueError:
        return False
    return path.stat().st_size == tamanho and sha256_arquivo(path) == partes[0].lower()


def _escrever_manifesto_local(path: Path) -> None:
    destino = path.with_name(MANIFESTO_CURADORIA)
    destino.write_text(f"{sha256_arquivo(path)} {path.stat().st_size}\n", encoding="utf-8")
    os.chmod(destino, 0o644)


def _garantir_curadoria(data_dir: Path, *, token: str, tag: str, repo: str) -> None:
    """Baixa rotulos_curados.csv. Se a release não o lista no SHA, valida tamanho e grava um manifesto local."""

    path = data_dir / CURADORIA
    sha_path = data_dir / SHA_V2
    oficial = ler_manifesto(sha_path.read_text(encoding="utf-8")) if sha_path.exists() else {}
    esperado = oficial.get(CURADORIA)
    if esperado:
        if path.exists() and sha256_arquivo(path) == esperado:
            return
        if not token:
            raise RuntimeError(f"SHA-256 de {CURADORIA} não confere com {SHA_V2} e não há token para baixar.")
        assets = _assets_da_release(repo, tag, token)
        if CURADORIA not in assets:
            raise RuntimeError(f"A release {tag} não tem o asset {CURADORIA}.")
        _baixar_asset(assets[CURADORIA], token, path)
        if sha256_arquivo(path) != esperado:
            path.unlink(missing_ok=True)
            raise RuntimeError(f"SHA-256 de {CURADORIA} não confere depois do download.")
        return

    local = data_dir / MANIFESTO_CURADORIA
    if _manifesto_local_confere(path, local):
        return
    if not token:
        if path.exists() and path.stat().st_size >= TAMANHO_MINIMO_CURADORIA:
            _escrever_manifesto_local(path)
            return
        raise RuntimeError(
            f"{CURADORIA} ausente em {data_dir}. "
            "Defina DATAPACK_GITHUB_TOKEN para baixar a release datapack-v2."
        )
    assets = _assets_da_release(repo, tag, token)
    if CURADORIA not in assets:
        raise RuntimeError(f"A release {tag} não tem o asset {CURADORIA}.")
    _baixar_asset(assets[CURADORIA], token, path)
    if path.stat().st_size < TAMANHO_MINIMO_CURADORIA:
        path.unlink(missing_ok=True)
        raise RuntimeError(f"{CURADORIA} veio menor do que o arquivo publicado.")
    _escrever_manifesto_local(path)
    os.chmod(path, 0o644)
