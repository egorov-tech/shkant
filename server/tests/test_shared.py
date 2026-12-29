"""Общий вход: пароль один на цех, имя выбирают из списка."""
import psycopg
import pytest

from shkant.__main__ import add_person, add_user

from .conftest import PASSWORD
from .test_shop import DRILL, act, done


@pytest.fixture
def people(dsn):
    with psycopg.connect(dsn) as db:
        add_user(db, "ceh", "Цех", "shared", None, PASSWORD)
        return {name: add_person(db, name, stage) for name, stage in (("Марат", 2), ("Лена", None))}


def pick(c, person):
    return c.post("/api/person", json={"id": person})


def mark(c, person, i):
    return act(c, type="done", ids=[i], stage=2, person=person)


def test_name_is_required_and_written_to_log(enter, people):
    c = enter("ceh")
    me = c.get("/api/me").json()
    assert me["shared"] and me["person"] is None
    assert [(p["name"], p["stage"]) for p in me["people"]] == [("Лена", None), ("Марат", 2)]
    assert done(c, DRILL[0]).status_code == 403
    assert pick(c, people["Марат"]).status_code == 200
    me = c.get("/api/me").json()
    assert (me["name"], me["place"], me["person"]) == ("Марат", 2, people["Марат"])
    r = mark(c, people["Марат"], DRILL[0])
    assert r.json()["state"]["log"][-1]["who"] == "Марат"


def test_two_devices_keep_their_own_names(enter, people):
    a, b = enter("ceh"), enter("ceh")
    pick(a, people["Марат"])
    pick(b, people["Лена"])
    mark(a, people["Марат"], DRILL[0])
    log = mark(b, people["Лена"], DRILL[1]).json()["state"]["log"]
    assert [e["who"] for e in log] == ["Марат", "Лена"]


def test_mark_is_refused_when_name_changed_in_another_tab(enter, people):
    c = enter("ceh")
    pick(c, people["Марат"])
    pick(c, people["Лена"])
    assert mark(c, people["Марат"], DRILL[0]).status_code == 403
    assert c.get("/api/state").json()["v"] == 1


def test_log_shows_who_cancelled(enter, people):
    a, b = enter("ceh"), enter("ceh")
    pick(a, people["Марат"])
    pick(b, people["Лена"])
    entry = mark(a, people["Марат"], DRILL[0]).json()["entry"]
    e = act(b, type="cancel", entry=entry, person=people["Лена"]).json()["state"]["log"][-1]
    assert (e["who"], e["cancelled"], e["cancelled_who"]) == ("Марат", True, "Лена")


def test_removed_person_cannot_mark(dsn, enter, people):
    c = enter("ceh")
    pick(c, people["Марат"])
    with psycopg.connect(dsn) as db:
        db.execute("update people set active = false where name = 'Марат'")
    assert mark(c, people["Марат"], DRILL[0]).status_code == 403
    assert pick(c, people["Марат"]).status_code == 422
    assert [p["name"] for p in c.get("/api/me").json()["people"]] == ["Лена"]


def test_personal_login_cannot_take_a_name(enter, people):
    c = enter("timur")
    assert pick(c, people["Лена"]).status_code == 403
    assert "people" not in c.get("/api/me").json()
    assert done(c, DRILL[0]).json()["state"]["log"][-1]["who"] == "Тимур"
