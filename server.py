"""Serve the Tuni web app and its authenticated, SQL-backed API."""

from contextlib import asynccontextmanager
from hashlib import scrypt, sha256
from hmac import compare_digest
import os
from pathlib import Path
import secrets
import time
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from database import Database


ROOT = Path(__file__).resolve().parent
COOKIE = "tuni_session"
SESSION_SECONDS = 7 * 24 * 60 * 60
DUMMY_SALT = b"tuni-login-check"
SIGN_IN_ERROR = "ইমেইল বা পাসওয়ার্ড সঠিক নয়।"
FILES = {"app.js", "commands.js", "intent-model.js", "style.css", "theme.js"}


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Credentials(Payload):
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value):
        return value.strip().lower() if isinstance(value, str) else value


class ListItem(Payload):
    id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=140)
    done: bool


class Message(Payload):
    text: str = Field(max_length=400_000)
    user: bool
    time: int = Field(ge=0, le=253_402_300_799_999)


class Profile(Payload):
    name: str = Field(min_length=1, max_length=50, pattern=r"\S")
    hideDone: bool = False
    theme: Literal["day", "night"] = "day"
    tasks: list[ListItem] = Field(default_factory=list)
    shopping: list[ListItem] = Field(default_factory=list)
    messages: list[Message] = Field(default_factory=list)

    @model_validator(mode="after")
    def distinct_items(self):
        for group in (self.tasks, self.shopping):
            if len({row.id for row in group}) != len(group):
                raise ValueError("Duplicate list item IDs")
        return self


class Registration(Credentials):
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(min_length=1, max_length=50, pattern=r"\S")
    restore: Profile | None = None


class Update(Payload):
    accountId: str = Field(min_length=1, max_length=36)
    revision: int = Field(ge=0)
    state: Profile


def password_hash(password, salt):
    return scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)


def token_hash(token):
    return sha256(token.encode()).hexdigest()


def create_app(db_path=None, database_url=None):
    path = Path(db_path or os.environ.get("TUNI_DB", ROOT / "data" / "tuni.sqlite3"))
    url = database_url if database_url is not None else os.environ.get("DATABASE_URL", "")
    public_origin = os.environ.get("RENDER_EXTERNAL_URL", "").rstrip("/")
    store = Database(path, url)
    sql = store.execute

    @asynccontextmanager
    async def lifespan(application):
        if os.environ.get("TUNI_REQUIRE_POSTGRES") == "1" and not url:
            raise RuntimeError("Set DATABASE_URL to a PostgreSQL connection string.")
        store.initialize()
        yield

    application = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    application.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")

    @application.middleware("http")
    async def response_headers(request, call_next):
        if request.url.path.startswith("/api/"):
            length = request.headers.get("content-length")
            if length and length.isdigit() and int(length) > 16 * 1024 * 1024:
                return JSONResponse({"detail": "ডেটা খুব বড়। কিছু চ্যাট মুছে আবার চেষ্টা করো।"}, status_code=413)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @application.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        return JSONResponse({"detail": "দেওয়া তথ্যগুলো ঠিক আছে কি না দেখে আবার চেষ্টা করো।"}, status_code=422)

    def check_origin(request):
        origin = request.headers.get("origin")
        expected = public_origin or f"{request.url.scheme}://{request.url.netloc}"
        if origin and origin != expected:
            raise HTTPException(403, "টুনির পেজ থেকে আবার চেষ্টা করো।")

    def start_session(db, request, account_id):
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        sql(db, "DELETE FROM sessions WHERE expires <= ?", (now,))
        if previous := request.cookies.get(COOKIE):
            sql(db, "DELETE FROM sessions WHERE token_hash = ?", (token_hash(previous),))
        sql(db, "INSERT INTO sessions (token_hash, account_id, expires) VALUES (?, ?, ?)",
            (token_hash(token), account_id, now + SESSION_SECONDS))
        return token

    def session_cookie(response, request, token):
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, samesite="lax",
                            secure=request.url.scheme == "https" or public_origin.startswith("https://"))

    def current_account(db, request):
        if token := request.cookies.get(COOKIE):
            account = sql(db,
                """SELECT a.id, a.email FROM accounts a JOIN sessions s ON a.id = s.account_id
                   WHERE s.token_hash = ? AND s.expires > ?""", (token_hash(token), int(time.time()))).fetchone()
            if account:
                return dict(account)
        raise HTTPException(401, "আবার সাইন ইন করো।")

    def workspace(db, account):
        return {"account": dict(account), **store.read_profile(db, account["id"])}

    @application.get("/")
    def index():
        return FileResponse(ROOT / "index.html", headers={"Cache-Control": "no-cache"})

    @application.get("/health")
    def health():
        return {"status": "ok"}

    @application.post("/api/accounts", status_code=201)
    def register(payload: Registration, request: Request, response: Response):
        check_origin(request)
        salt = secrets.token_bytes(16)
        account = {"id": str(uuid4()), "email": payload.email}
        hashed = password_hash(payload.password, salt)
        state = payload.restore or Profile(name=payload.name)
        with store.connect(write=True) as db:
            result = sql(db,
                "INSERT INTO accounts (id, email, salt, password_hash) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING",
                (account["id"], account["email"], salt, hashed))
            if result.rowcount != 1:
                raise HTTPException(409, "এই ইমেইলে অ্যাকাউন্ট আছে। সাইন ইন করো।")
            sql(db, "INSERT INTO profiles (account_id, name, hide_done, theme) VALUES (?, ?, ?, ?)",
                (account["id"], payload.name.strip(), int(state.hideDone), state.theme))
            if payload.restore:
                store.write_lists_and_chat(db, account["id"], state)
            token = start_session(db, request, account["id"])
            result = workspace(db, account)
        session_cookie(response, request, token)
        return result

    @application.post("/api/session")
    def login(payload: Credentials, request: Request, response: Response):
        check_origin(request)
        with store.connect() as db:
            user = sql(db, "SELECT id, email, salt, password_hash FROM accounts WHERE email = ?", (payload.email,)).fetchone()
        actual = password_hash(payload.password, user["salt"] if user else DUMMY_SALT)
        if not user or not compare_digest(actual, user["password_hash"]):
            raise HTTPException(401, SIGN_IN_ERROR)
        with store.connect(write=True) as db:
            token = start_session(db, request, user["id"])
            result = workspace(db, {"id": user["id"], "email": user["email"]})
        session_cookie(response, request, token)
        return result

    @application.get("/api/session")
    def get_session(request: Request):
        with store.connect() as db:
            return workspace(db, current_account(db, request))

    @application.delete("/api/session", status_code=204)
    def logout(request: Request):
        check_origin(request)
        if token := request.cookies.get(COOKIE):
            with store.connect(write=True) as db:
                sql(db, "DELETE FROM sessions WHERE token_hash = ?", (token_hash(token),))
        response = Response(status_code=204)
        response.delete_cookie(COOKIE)
        return response

    @application.put("/api/state")
    def update(payload: Update, request: Request):
        check_origin(request)
        with store.connect(write=True) as db:
            account = current_account(db, request)
            if account["id"] != payload.accountId:
                raise HTTPException(401, "এই ডেটা সেভ করতে আগের অ্যাকাউন্টে সাইন ইন করো।")
            state = payload.state
            updated = sql(db,
                """UPDATE profiles SET name = ?, hide_done = ?, theme = ?, revision = revision + 1
                   WHERE account_id = ? AND revision = ?""",
                (state.name.strip(), int(state.hideDone), state.theme, account["id"], payload.revision))
            if updated.rowcount != 1:
                raise HTTPException(409, "অন্য ট্যাবে বা ডিভাইসে ডেটা বদলেছে। সেভ করা ডেটা লোড করো।")
            store.write_lists_and_chat(db, account["id"], state)
        return {"revision": payload.revision + 1}

    @application.get("/{file}")
    def frontend(file: str):
        if file not in FILES:
            raise HTTPException(404)
        return FileResponse(ROOT / file, headers={"Cache-Control": "no-cache"})

    return application


app = create_app()
