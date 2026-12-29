"""Изделия цеха. Файл workshop.json собирают из src/model.ts, руками его не правят."""
import json
from pathlib import Path

DATA = json.loads((Path(__file__).parent / "workshop.json").read_text(encoding="utf-8"))
STAGES: list[str] = DATA["stages"]
DONE = len(STAGES)
DID: list[str] = DATA["did"]
PROBLEMS: dict[str, str] = DATA["problems"]
DAYS: list[int] = DATA["days"]
ORDERS = {o["n"]: o for o in DATA["orders"]}
MODULES = {m["id"]: m | {"order": o["n"]} for o in DATA["orders"] for m in o["modules"]}
PARTS = {p["id"]: p | {"module": m["id"]} for m in MODULES.values() for p in m["parts"]}
