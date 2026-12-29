"""Правила цеха. Клиент присылает только намерение, проверки, автора, текст и время ставит сервер."""
from typing import Literal

from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from .workshop import DAYS, DID, DONE, MODULES, ORDERS, PARTS, PROBLEMS

STALE = "Данные уже изменились, экран обновлён"
WORKER = {"done", "problem", "cancel"}


class Refused(Exception):
    def __init__(self, status: int, text: str):
        super().__init__(text)
        self.status, self.text = status, text


class Action(BaseModel):
    model_config = ConfigDict(extra="ignore")
    type: Literal["done", "problem", "resume", "recut", "supply", "due", "first", "cancel"]
    ids: list[str] = Field(default=[], max_length=60)
    stage: int | None = None
    problem: Literal["material", "defect", "machine"] | None = None
    order: int | None = None
    day: int | None = None
    on: bool | None = None
    entry: int | None = None
    person: int | None = None


def act(db: Connection, user: dict, a: Action) -> int:
    """Одно действие в одной транзакции. Блокировка строки shop выстраивает одновременные отметки по очереди."""
    if user["role"] == "manager" or (user["role"] == "worker" and a.type not in WORKER):
        raise Refused(403, "Для этого действия нужны права мастера")
    # Имя могли сменить в соседней вкладке: отметка не должна уйти под чужим
    if user["shared"] and (user["person"] is None or a.person != user["person"]):
        raise Refused(403, "Сначала выберите имя")
    shop = db.execute("select first_order from shop for update").fetchone()
    entry = globals()[f"_{a.type}"](db, user, a, shop)
    db.execute("update shop set version = version + 1")
    return entry


def _parts(db: Connection, ids: list[str]) -> dict[str, dict]:
    if not ids or len(set(ids)) != len(ids) or any(i not in PARTS for i in ids):
        raise Refused(422, "Нет такой детали")
    rows = db.execute("select id, stage, problem from parts where id = any(%s)", (ids,)).fetchall()
    return {r["id"]: r for r in rows}


def _task(db: Connection, user: dict, a: Action) -> str:
    """Задание участка: до присадки одна деталь, со сборки весь модуль. Возвращает его название."""
    if a.stage is None or not 0 <= a.stage < DONE:
        raise Refused(422, "Нет такого участка")
    if user["role"] == "worker" and user["stage"] != a.stage:
        raise Refused(403, "Это работа другого участка")
    found = _parts(db, a.ids)
    module = MODULES[PARTS[a.ids[0]]["module"]]
    need = {p["id"] for p in module["parts"]} if a.stage >= 3 else {a.ids[0]}
    if set(a.ids) != need:
        raise Refused(422, "Со сборки отмечают весь модуль, до неё по одной детали")
    if any(p["stage"] != a.stage or p["problem"] for p in found.values()):
        raise Refused(409, STALE)
    if a.stage >= 3:
        return f"{module['name']}, {ORDERS[module['order']]['title'].lower()}"
    return f"{PARTS[a.ids[0]]['name']}, {module['name'].lower()}"


def _write(db, user, kind, text, before, ids=(), order=None, stage=None) -> int:
    return db.execute(
        "insert into entries (user_id, person_id, who, kind, text, ids, order_n, stage, before)"
        " values (%s, %s, %s, %s, %s, %s, %s, %s, %s) returning id",
        (user["id"], user["person"], user["name"], kind, text, list(ids), order, stage, Jsonb(before)),
    ).fetchone()["id"]


def _change(db, user, kind, text, ids, stage_to: int | None, problem: str | None, stage=None) -> int:
    before = {i: [p["stage"], p["problem"]] for i, p in _parts(db, ids).items()}
    db.execute(
        "update parts set stage = coalesce(%s, stage), problem = %s where id = any(%s)", (stage_to, problem, ids)
    )
    return _write(db, user, kind, text, {"parts": before}, ids=ids, stage=stage)


def _done(db, user, a, shop) -> int:
    name = _task(db, user, a)
    return _change(db, user, "done", f"{name}: {DID[a.stage].lower()}", a.ids, a.stage + 1, None, a.stage)


def _problem(db, user, a, shop) -> int:
    if not a.problem:
        raise Refused(422, "Укажите, что случилось")
    name = _task(db, user, a)
    return _change(db, user, "problem", f"{name}: {PROBLEMS[a.problem].lower()}", a.ids, None, a.problem)


def _resume(db, user, a, shop) -> int:
    if any(p["problem"] in (None, "supply") for p in _parts(db, a.ids).values()):
        raise Refused(409, STALE)
    return _change(db, user, "resume", "Детали снова в очереди", a.ids, None, None)


def _recut(db, user, a, shop) -> int:
    if any(p["problem"] != "defect" for p in _parts(db, a.ids).values()):
        raise Refused(409, STALE)
    return _change(db, user, "recut", "Брак отправлен на раскрой заново", a.ids, 0, None)


def _supply(db, user, a, shop) -> int:
    ids = [r["id"] for r in db.execute("select id from parts where problem = 'supply' order by id").fetchall()]
    if not ids:
        raise Refused(409, STALE)
    return _change(db, user, "supply", "Кромку привезли, детали снова в очереди", ids, None, None)


def _due(db, user, a, shop) -> int:
    if a.order not in ORDERS or a.day not in DAYS:
        raise Refused(422, "Нет такого заказа или дня")
    old = db.execute("select due from orders where n = %s", (a.order,)).fetchone()["due"]
    if old == a.day:
        raise Refused(409, STALE)
    db.execute("update orders set due = %s where n = %s", (a.day, a.order))
    text = f"{ORDERS[a.order]['title']}: срок перенесён на {a.day} апреля"
    return _write(db, user, "due", text, {"due": old}, order=a.order)


def _first(db, user, a, shop) -> int:
    if a.order not in ORDERS or a.on is None:
        raise Refused(422, "Нет такого заказа")
    old = shop["first_order"]
    if (old == a.order) == a.on:
        raise Refused(409, STALE)
    db.execute("update shop set first_order = %s", (a.order if a.on else None,))
    text = f"{ORDERS[a.order]['title']}: {'делаем в первую очередь' if a.on else 'снова в общей очереди'}"
    return _write(db, user, "first", text, {"first": old}, order=a.order)


# Отменить можно запись, после которой эти же данные никто не менял
CANCELABLE = """e.cancelled_at is null
  and (%(role)s = 'master' or (%(role)s = 'worker' and e.user_id = %(user)s))
  and not exists (select 1 from entries x where x.id > e.id and x.cancelled_at is null and (
    x.ids && e.ids or (e.kind = 'due' and x.kind = 'due' and x.order_n = e.order_n)
    or (e.kind = 'first' and x.kind = 'first')))"""


def _cancel(db, user, a, shop) -> int:
    e = db.execute(
        f"select e.*, ({CANCELABLE}) as ok from entries e where id = %(entry)s",
        {"role": user["role"], "user": user["id"], "entry": a.entry},
    ).fetchone()
    if not e:
        raise Refused(422, "Нет такой записи")
    if user["role"] == "worker" and e["user_id"] != user["id"]:
        raise Refused(403, "Чужую отметку отменяет мастер")
    if not e["ok"]:
        raise Refused(409, STALE)
    before = e["before"]
    for i, (stage, problem) in before.get("parts", {}).items():
        db.execute("update parts set stage = %s, problem = %s where id = %s", (stage, problem, i))
    if "due" in before:
        db.execute("update orders set due = %s where n = %s", (before["due"], e["order_n"]))
    if "first" in before:
        db.execute("update shop set first_order = %s", (before["first"],))
    db.execute(
        "update entries set cancelled_at = now(), cancelled_by = %s, cancelled_who = %s where id = %s",
        (user["id"], user["name"], e["id"]),
    )
    return e["id"]


def state(db: Connection, user: dict, tz: str) -> dict:
    shop = db.execute("select version, first_order from shop").fetchone()
    log = db.execute(
        f"""select e.id, e.who, e.text, e.ids, e.stage, e.cancelled_at is not null as cancelled, e.cancelled_who,
          (extract(hour from e.at at time zone %(tz)s) * 60 + extract(minute from e.at at time zone %(tz)s))::int as at,
          to_char(e.at at time zone %(tz)s, 'DD.MM') as day, ({CANCELABLE}) as cancelable
        from entries e order by e.id desc limit 300""",
        {"tz": tz, "role": user["role"], "user": user["id"]},
    ).fetchall()
    parts = db.execute("select id, stage, problem from parts").fetchall()
    return {
        "v": shop["version"],
        "first": shop["first_order"],
        "due": {o["n"]: o["due"] for o in db.execute("select n, due from orders").fetchall()},
        "parts": {p["id"]: {"stage": p["stage"]} | ({"problem": p["problem"]} if p["problem"] else {}) for p in parts},
        "log": log[::-1],
    }
