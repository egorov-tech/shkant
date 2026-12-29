import os
import shutil
import subprocess

import psycopg
import pytest
from fastapi.testclient import TestClient

from shkant import __main__ as cli
from shkant.__main__ import add_user, init
from shkant.app import create_app

PEOPLE = [
    ("oleg", "Олег", "worker", 0), ("irina", "Ирина", "worker", 1), ("timur", "Тимур", "worker", 2),
    ("pavel", "Павел", "worker", 3), ("sveta", "Света", "worker", 4), ("timur2", "Рустам", "worker", 2),
    ("master", "Мастер", "master", None), ("boss", "Анна", "manager", None),
]
PASSWORD = "test-password"
# Хеш считается долго нарочно. Тестам хватает одного на всех
HASHED = cli.hash_password(PASSWORD)


@pytest.fixture(scope="session")
def cluster(tmp_path_factory):
    """Своя временная база. Если есть TEST_DATABASE_URL, берём её: таблицы там будут удалены."""
    if url := os.environ.get("TEST_DATABASE_URL"):
        yield url
        return
    if not shutil.which("initdb"):
        pytest.skip("Нужен PostgreSQL или TEST_DATABASE_URL")
    data = tmp_path_factory.mktemp("pg") / "data"
    port = "55439"
    run = lambda *c: subprocess.run(c, check=True, stdout=subprocess.DEVNULL)
    run("initdb", "-D", str(data), "-U", "shkant", "-A", "trust", "-E", "UTF8", "--locale=C")
    run("pg_ctl", "-D", str(data), "-w", "-l", f"{data}.log", "-o", f"-p {port} -h 127.0.0.1 -k ''", "start")
    try:
        yield f"postgresql://shkant@127.0.0.1:{port}/postgres"
    finally:
        run("pg_ctl", "-D", str(data), "-m", "immediate", "stop")


@pytest.fixture
def dsn(cluster, monkeypatch):
    monkeypatch.setattr(cli, "hash_password", lambda _: HASHED)
    with psycopg.connect(cluster) as db:
        db.execute("drop schema public cascade")
        db.execute("create schema public")
        init(db)
        for login, name, role, stage in PEOPLE:
            add_user(db, login, name, role, stage, PASSWORD)
    return cluster


@pytest.fixture
def app(dsn):
    app = create_app(dsn, secure=False, tz="UTC")
    with TestClient(app):
        yield app


@pytest.fixture
def enter(app):
    def _enter(login: str) -> TestClient:
        c = TestClient(app)
        assert c.post("/api/login", json={"login": login, "password": PASSWORD}).status_code == 200
        return c

    return _enter
