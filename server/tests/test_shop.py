import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from shkant.app import create_app
from shkant.workshop import MODULES, PARTS

from .conftest import PASSWORD

READY = "214-1-1"  # присадка, ждёт сборки вместе с модулем
DRILL = ["217-2-1", "217-2-2", "217-2-3"]  # ждут присадки


def act(c, **a):
    return c.post("/api/act", json=a)


def part(c, i):
    return c.get("/api/state").json()["parts"][i]


def done(c, i, stage=2):
    return act(c, type="done", ids=[i], stage=stage)


def test_same_rules_as_demo(enter):
    """Одна цепочка действий даёт в демо (TypeScript) и на сервере одно состояние."""
    c, entries = enter("master"), []
    parts = c.get("/api/state").json()["parts"]
    for n, step in enumerate(json.loads((Path(__file__).parent / "replay.json").read_text())):
        send = dict(step["send"])
        if "cancels" in send:
            send["entry"] = entries[send.pop("cancels")]
        r = act(c, **send)
        assert r.status_code == 200, (n, send, r.text)
        entries.append(r.json()["entry"])
        s = r.json()["state"]
        parts |= step["changed"]
        assert (s["parts"], s["due"], s["first"]) == (parts, step["due"], step["first"]), (n, send)
        if step["text"]:
            assert s["log"][-1]["text"] == step["text"]


def test_simultaneous_marks_count_once(enter):
    people = [enter("timur"), enter("timur2"), enter("master")] * 4
    with ThreadPoolExecutor(12) as pool:
        codes = sorted(r.status_code for r in pool.map(lambda c: done(c, DRILL[0]), people))
    assert codes == [200] + [409] * 11
    s = people[0].get("/api/state").json()
    assert s["parts"][DRILL[0]] == {"stage": 3} and len(s["log"]) == 1


def test_undo_keeps_marks_of_others(enter):
    a, b = enter("timur"), enter("timur2")
    mine = done(a, DRILL[0]).json()["entry"]
    done(b, DRILL[1])
    assert act(a, type="cancel", entry=mine).status_code == 200
    assert part(a, DRILL[0]) == {"stage": 2} and part(a, DRILL[1]) == {"stage": 3}
    log = a.get("/api/state").json()["log"]
    assert [(e["who"], e["cancelled"]) for e in log] == [("Тимур", True), ("Рустам", False)]
    assert act(a, type="cancel", entry=mine).status_code == 409


def test_cannot_undo_after_part_moved_on(enter):
    oleg, irina = enter("oleg"), enter("irina")
    entry = done(oleg, "220-3-1", 0).json()["entry"]
    second = done(irina, "220-3-1", 1).json()["entry"]
    assert act(oleg, type="cancel", entry=entry).status_code == 409
    act(irina, type="cancel", entry=second)
    assert act(oleg, type="cancel", entry=entry).status_code == 200


def test_undo_of_due_and_first(enter):
    m = enter("master")
    due = act(m, type="due", order=214, day=16).json()["entry"]
    first = act(m, type="first", order=217, on=True).json()["entry"]
    act(m, type="due", order=212, day=15)
    act(m, type="cancel", entry=due)
    s = act(m, type="cancel", entry=first).json()["state"]
    assert (s["due"]["214"], s["due"]["212"], s["first"]) == (14, 15, None)


def test_assembly_needs_whole_module(enter):
    pavel = enter("pavel")
    ids = [p["id"] for p in MODULES["214-1"]["parts"]]
    assert act(pavel, type="done", ids=[READY], stage=3).status_code == 422
    assert act(pavel, type="done", ids=ids[:-1] + ["214-2-1"], stage=3).status_code == 422
    assert act(pavel, type="done", ids=ids, stage=3).status_code == 200
    # У секции 2 шкафа детали ещё не просверлены
    unready = [p["id"] for p in MODULES["217-2"]["parts"]]
    assert act(pavel, type="done", ids=unready, stage=3).status_code == 409


def test_one_part_at_a_time_before_assembly(enter):
    assert act(enter("timur"), type="done", ids=DRILL, stage=2).status_code == 422


@pytest.mark.parametrize("a", [
    {"type": "resume", "ids": [DRILL[0]]}, {"type": "recut", "ids": [DRILL[0]]}, {"type": "resume", "ids": ["214-3-1"]},
    {"type": "due", "order": 214, "day": 14}, {"type": "first", "order": 214, "on": False},
])
def test_master_cannot_act_on_stale_screen(enter, a):
    assert act(enter("master"), **a).status_code == 409


@pytest.mark.parametrize("a", [
    {"type": "done", "ids": [], "stage": 2}, {"type": "done", "ids": ["x"], "stage": 2},
    {"type": "done", "ids": [DRILL[0]], "stage": 5}, {"type": "done", "ids": [DRILL[0]] * 2, "stage": 2},
    {"type": "problem", "ids": [DRILL[0]], "stage": 2}, {"type": "problem", "ids": [DRILL[0]], "stage": 2, "problem": "supply"},
    {"type": "due", "order": 214, "day": 17}, {"type": "due", "order": 1, "day": 16}, {"type": "cancel", "entry": 999},
    {"type": "cancel"}, {"type": "drop"},
])
def test_bad_requests_change_nothing(enter, a):
    m = enter("master")
    assert act(m, **a).status_code == 422
    assert m.get("/api/state").json()["v"] == 1


FULL = {
    "done": {"ids": [DRILL[0]], "stage": 2}, "problem": {"ids": [DRILL[0]], "stage": 2, "problem": "defect"},
    "resume": {"ids": [DRILL[0]]}, "recut": {"ids": [DRILL[0]]}, "supply": {}, "due": {"order": 214, "day": 16},
    "first": {"order": 214, "on": True}, "cancel": {"entry": 1},
}


@pytest.mark.parametrize("login,kind", [
    *(("boss", k) for k in FULL), *(("timur", k) for k in ("resume", "recut", "supply", "due", "first")),
    ("oleg", "done"), ("oleg", "problem"), ("oleg", "cancel"),
])
def test_roles(enter, login, kind):
    done(enter("timur2"), DRILL[1])  # запись, которую чужие отменить не могут
    c = enter(login)
    assert act(c, type=kind, **FULL[kind]).status_code == 403
    s = c.get("/api/state").json()
    assert s["v"] == 2 and not any(e["cancelable"] for e in s["log"])


def test_every_api_needs_login(app):
    c = TestClient(app)
    for r in (c.get("/api/me"), c.get("/api/state"), act(c, type="supply")):
        assert r.status_code == 401


def test_other_site_is_refused(enter):
    c = enter("master")
    r = c.post("/api/act", json={"type": "supply"}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403
    assert act(c, type="supply").status_code == 200


def test_session(app, enter):
    c = enter("timur")
    cookie = c.cookies["shkant"]
    assert c.get("/api/me").json() == {"name": "Тимур", "role": "worker", "stage": 2}
    c.post("/api/logout")
    assert TestClient(app, cookies={"shkant": cookie}).get("/api/me").status_code == 401


def test_cookie_flags(dsn):
    with TestClient(create_app(dsn), base_url="https://testserver") as c:
        cookie = c.post("/api/login", json={"login": " Master ", "password": PASSWORD}).headers["set-cookie"].lower()
    assert "httponly" in cookie and "secure" in cookie and "samesite=strict" in cookie


def test_password_guessing_is_slowed(app, enter):
    c = TestClient(app)
    codes = [c.post("/api/login", json={"login": "boss", "password": "x"}).status_code for _ in range(6)]
    assert codes == [401] * 5 + [429]
    assert c.post("/api/login", json={"login": "boss", "password": PASSWORD}).status_code == 429
    enter("master")


def test_state_survives_restart_and_skips_unchanged(dsn, enter):
    v = done(enter("timur"), DRILL[0]).json()["state"]["v"]
    with TestClient(create_app(dsn, secure=False)) as c:
        c.post("/api/login", json={"login": "boss", "password": PASSWORD})
        assert part(c, DRILL[0]) == {"stage": 3}
        assert c.get(f"/api/state?v={v}").json() == {"v": v}


def test_every_part_is_loaded(enter):
    assert set(enter("boss").get("/api/state").json()["parts"]) == set(PARTS)
