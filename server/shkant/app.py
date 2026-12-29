import os
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg import IsolationLevel
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

from . import auth
from .actions import Action, Refused, act, state

COOKIE = "shkant"
SITE = Path(__file__).parents[2] / "dist-server"
HEADERS = {
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;"
    " frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
}


class Login(BaseModel):
    login: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=200)


class Person(BaseModel):
    id: int


def create_app(dsn: str, *, secure: bool = True, tz: str = "Europe/Moscow", site: Path = SITE) -> FastAPI:
    pool = ConnectionPool(dsn, min_size=1, max_size=10, open=False, kwargs={"row_factory": dict_row})

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        pool.open(wait=True, timeout=10)
        yield
        pool.close()

    app = FastAPI(lifespan=lifespan, openapi_url=None)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        origin = request.headers.get("origin")
        if request.method != "GET" and origin and urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Запрос с другого сайта"}, 403)
        response = await call_next(request)
        response.headers.update(HEADERS)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(Refused)
    def refused(_: Request, e: Refused):
        return JSONResponse({"detail": e.text}, e.status)

    def user_of(db, request: Request) -> dict:
        user = auth.who(db, request.cookies.get(COOKIE))
        if not user:
            raise HTTPException(401, "Войдите ещё раз")
        return user

    @app.post("/api/login")
    def login(body: Login, request: Request, response: Response):
        name, ip = body.login.strip().lower(), request.client.host if request.client else ""
        with pool.connection() as db:
            if auth.blocked(db, name, ip):
                raise HTTPException(429, "Слишком много попыток. Подождите 10 минут")
            token = auth.login(db, name, body.password, ip)
        if not token:
            raise HTTPException(401, "Логин или пароль не подошли")
        response.set_cookie(
            COOKIE, token, max_age=auth.DAYS * 86400, httponly=True, secure=secure, samesite="strict"
        )
        return {"ok": True}

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        with pool.connection() as db:
            auth.logout(db, request.cookies.get(COOKIE))
        response.delete_cookie(COOKIE)
        return {"ok": True}

    @app.get("/api/me")
    def me(request: Request):
        with pool.connection() as db:
            user = user_of(db, request)
            out = {k: user[k] for k in ("name", "role", "stage")}
            if user["shared"]:
                out |= {"shared": True, "person": user["person"], "place": user["place"], "people": auth.people(db)}
        return out

    @app.post("/api/person")
    def pick(body: Person, request: Request):
        with pool.connection() as db:
            if not user_of(db, request)["shared"]:
                raise Refused(403, "У вас личный вход")
            if not auth.pick(db, request.cookies[COOKIE], body.id):
                raise Refused(422, "Этого имени уже нет в списке")
        return {"ok": True}

    @app.get("/api/state")
    def get_state(request: Request, v: int = 0):
        with pool.connection() as db:
            # Все запросы ниже видят один и тот же момент, даже если рядом кто-то отмечает деталь
            db.isolation_level = IsolationLevel.REPEATABLE_READ
            try:
                with db.transaction():
                    user = user_of(db, request)
                    if db.execute("select version from shop").fetchone()["version"] == v:
                        return {"v": v}
                    return state(db, user, tz)
            finally:
                db.isolation_level = None

    @app.post("/api/act")
    def post_act(a: Action, request: Request):
        with pool.connection() as db:
            user = user_of(db, request)
            entry = act(db, user, a)
            return {"entry": entry, "state": state(db, user, tz)}

    if site.is_dir():
        app.mount("/", StaticFiles(directory=site, html=True))
    return app


def from_env() -> FastAPI:
    return create_app(
        os.environ["DATABASE_URL"],
        secure=os.environ.get("INSECURE_COOKIE") != "1",
        tz=os.environ.get("SHOP_TZ", "Europe/Moscow"),
    )
