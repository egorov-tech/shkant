"""Команды: init, add, off, password, person, person-off. База берётся из DATABASE_URL."""
import argparse
import getpass
import os
import sys
from pathlib import Path

import psycopg

from .auth import hash_password
from .workshop import DATA, STAGES


def init(db: psycopg.Connection) -> None:
    db.execute((Path(__file__).parent / "schema.sql").read_text(encoding="utf-8"))
    db.execute("insert into shop default values")
    with db.cursor() as cur:
        cur.executemany("insert into orders (n, due) values (%s, %s)", [(o["n"], o["due"]) for o in DATA["orders"]])
        cur.executemany(
            "insert into parts (id, order_n, stage, problem) values (%s, %s, %s, %s)",
            [
                (p["id"], o["n"], p["stage"], p.get("problem"))
                for o in DATA["orders"] for m in o["modules"] for p in m["parts"]
            ],
        )


def add_user(db: psycopg.Connection, login: str, name: str, role: str, stage: int | None, password: str) -> None:
    shared = role == "shared"
    db.execute(
        "insert into users (login, name, role, stage, shared, password) values (%s, %s, %s, %s, %s, %s)",
        (login.strip().lower(), name.strip(), "master" if shared else role, stage, shared, hash_password(password)),
    )


def add_person(db: psycopg.Connection, name: str, stage: int | None) -> int:
    """Имя для общего входа. Убранное раньше возвращается в список."""
    return db.execute(
        "insert into people (name, stage) values (%s, %s)"
        " on conflict (name) do update set stage = excluded.stage, active = true returning id",
        (name.strip(), stage),
    ).fetchone()[0]


def ask_password() -> str:
    # Пароль не принимаем аргументом: он остался бы в истории команд
    password = getpass.getpass("Пароль: ") if sys.stdin.isatty() else sys.stdin.readline().rstrip("\n")
    if len(password) < 8:
        sys.exit("Нужно не меньше 8 знаков")
    return password


def main() -> None:
    p = argparse.ArgumentParser(prog="python -m shkant")
    cmd = p.add_subparsers(dest="cmd", required=True)
    cmd.add_parser("init", help="создать таблицы и загрузить изделия")
    u = cmd.add_parser("add", help="добавить сотрудника")
    u.add_argument("login")
    u.add_argument("name")
    u.add_argument("role", choices=["worker", "master", "manager", "shared"], help="shared: общий вход")
    u.add_argument("--stage", choices=STAGES, help="участок рабочего")
    for name, text in (("off", "закрыть вход"), ("password", "сменить пароль и закрыть открытые входы")):
        cmd.add_parser(name, help=text).add_argument("login")
    n = cmd.add_parser("person", help="добавить имя для общего входа")
    n.add_argument("name")
    n.add_argument("--stage", choices=STAGES, help="какой участок открыть сразу")
    cmd.add_parser("person-off", help="убрать имя из списка").add_argument("name")
    a = p.parse_args()
    if a.cmd == "add" and (a.role == "worker") != bool(a.stage):
        sys.exit("Участок указывают рабочему, и только ему")
    with psycopg.connect(os.environ["DATABASE_URL"]) as db:
        if a.cmd == "init":
            if db.execute("select to_regclass('public.shop')").fetchone()[0]:
                sys.exit("Таблицы уже есть, ничего не меняю")
            init(db)
        elif a.cmd == "add":
            stage = STAGES.index(a.stage) if a.stage else None
            add_user(db, a.login, a.name, a.role, stage, ask_password())
        elif a.cmd == "person":
            add_person(db, a.name, STAGES.index(a.stage) if a.stage else None)
        elif a.cmd == "person-off":
            if not db.execute("update people set active = false where name = %s returning id", (a.name,)).fetchone():
                sys.exit("Нет такого имени")
        else:
            login = a.login.strip().lower()
            sql, args = ("active = false", ()) if a.cmd == "off" else ("password = %s", (hash_password(ask_password()),))
            row = db.execute(f"update users set {sql} where login = %s returning id", (*args, login)).fetchone()
            if not row:
                sys.exit("Нет такого логина")
            db.execute("delete from sessions where user_id = %s", row)
    print("Готово")


if __name__ == "__main__":
    main()
