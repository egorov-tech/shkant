import hashlib
import hmac
import secrets

from psycopg import Connection

DAYS = 14
_N, _R, _P = 2**15, 8, 1


def _scrypt(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P, maxmem=64 * 1024 * 1024)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}:{_scrypt(password, salt).hex()}"


_NOBODY = hash_password(secrets.token_hex(16))


def _matches(password: str, stored: str) -> bool:
    salt, digest = stored.split(":")
    return hmac.compare_digest(_scrypt(password, bytes.fromhex(salt)).hex(), digest)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def blocked(db: Connection, login: str, ip: str) -> bool:
    db.execute("delete from login_failures where at < now() - interval '10 minutes'")
    n = db.execute(
        "select count(*) filter (where ip = %s) as here, count(*) as total from login_failures where login = %s",
        (ip, login),
    ).fetchone()
    return n["here"] >= 5 or n["total"] >= 30


def login(db: Connection, name: str, password: str, ip: str) -> str | None:
    user = db.execute("select id, password from users where login = %s and active", (name,)).fetchone()
    # Для неизвестного логина считаем хеш всё равно: по времени ответа не узнать, есть ли такой человек
    if not _matches(password, user["password"] if user else _NOBODY) or not user:
        db.execute("insert into login_failures (login, ip) values (%s, %s)", (name, ip))
        return None
    db.execute("delete from login_failures where login = %s and ip = %s", (name, ip))
    db.execute("delete from sessions where expires < now()")
    token = secrets.token_urlsafe(32)
    db.execute(
        "insert into sessions (token, user_id, expires) values (%s, %s, now() + make_interval(days => %s))",
        (_token_hash(token), user["id"], DAYS),
    )
    return token


def who(db: Connection, token: str | None) -> dict | None:
    if not token:
        return None
    return db.execute(
        "select u.id, coalesce(p.name, u.name) as name, u.role, u.stage, u.shared, p.id as person, p.stage as place"
        " from sessions s join users u on u.id = s.user_id left join people p on p.id = s.person_id and p.active"
        " where s.token = %s and s.expires > now() and u.active",
        (_token_hash(token),),
    ).fetchone()


def people(db: Connection) -> list[dict]:
    return db.execute("select id, name, stage from people where active order by name").fetchall()


def pick(db: Connection, token: str, person: int) -> bool:
    """Имя хранится у входа, а не у пароля: на каждом устройстве своё."""
    return bool(db.execute(
        "update sessions set person_id = p.id from people p where p.id = %s and p.active and token = %s returning p.id",
        (person, _token_hash(token)),
    ).fetchone())


def logout(db: Connection, token: str | None) -> None:
    if token:
        db.execute("delete from sessions where token = %s", (_token_hash(token),))
