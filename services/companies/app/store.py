from pathlib import Path
from tempfile import TemporaryDirectory
from threading import RLock
import duckdb


class Store:
    def __init__(self, root: Path):
        self._lock = RLock()
        self._cache = {}
        # Large ordered exports can spill to disk. The application directory is read-only.
        self.temp = TemporaryDirectory(prefix="overb2b-companies-")
        self.con = duckdb.connect(config={
            "threads": 2, "memory_limit": "1GB", "temp_directory": self.temp.name,
        })
        for name in ("estabelecimentos", "perfil_municipio", "setor_h3r7"):
            self.con.read_parquet(str(root / (name + ".parquet"))).create_view(name)
        self.cities = self.con.execute("""
            SELECT lpad(cast(cod_municipio_ibge AS VARCHAR), 7, '0'), nome_municipio, sigla_uf, lat, lon
            FROM perfil_municipio ORDER BY nome_municipio, sigla_uf
        """).fetchall()

    def close(self):
        self.con.close()
        self.temp.cleanup()
