"""Tuni's per-account SQL storage for local SQLite or hosted PostgreSQL."""

from contextlib import contextmanager
from pathlib import Path
import sqlite3


SCHEMA = (
    """CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
        salt BYTEA NOT NULL, password_hash BYTEA NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, expires BIGINT NOT NULL,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
    )""",
    """CREATE TABLE IF NOT EXISTS profiles (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        name TEXT NOT NULL, hide_done INTEGER NOT NULL, theme TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0
    )""",
    """CREATE TABLE IF NOT EXISTS list_items (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        group_name TEXT NOT NULL CHECK (group_name IN ('tasks', 'shopping')),
        id TEXT NOT NULL, name TEXT NOT NULL, done INTEGER NOT NULL, position INTEGER NOT NULL,
        PRIMARY KEY (account_id, group_name, position),
        UNIQUE (account_id, group_name, id)
    )""",
    """CREATE TABLE IF NOT EXISTS chat_messages (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, text TEXT NOT NULL, is_user INTEGER NOT NULL, sent_at BIGINT NOT NULL,
        PRIMARY KEY (account_id, position)
    )""",
)


class Database:
    def __init__(self, path: Path, url: str = ""):
        self.path = path
        self.url = url

    @contextmanager
    def connect(self, *, write=False):
        if self.url:
            import psycopg
            from psycopg.rows import dict_row

            connection = psycopg.connect(self.url, row_factory=dict_row, connect_timeout=10)
            if not write:
                connection.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        else:
            connection = sqlite3.connect(self.path, timeout=10)
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        try:
            yield connection
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    def execute(self, connection, sql, values=()):
        return connection.execute(sql.replace("?", "%s") if self.url else sql, values)

    def insert_many(self, connection, sql, values):
        cursor = connection.cursor()
        try:
            cursor.executemany(sql.replace("?", "%s") if self.url else sql, values)
        finally:
            cursor.close()

    def initialize(self):
        if not self.url:
            self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect(write=True) as connection:
            for table in SCHEMA:
                self.execute(connection, table)

    def read_profile(self, connection, account_id):
        profile = self.execute(connection,
            "SELECT name, hide_done, theme, revision FROM profiles WHERE account_id = ?", (account_id,)).fetchone()
        rows = self.execute(connection,
            """SELECT group_name, id, name, done FROM list_items
               WHERE account_id = ? ORDER BY group_name, position""", (account_id,))
        state = {"name": profile["name"], "hideDone": bool(profile["hide_done"]),
                 "theme": profile["theme"], "tasks": [], "shopping": []}
        for row in rows:
            state[row["group_name"]].append({"id": row["id"], "name": row["name"], "done": bool(row["done"])})
        messages = self.execute(connection,
            "SELECT text, is_user, sent_at FROM chat_messages WHERE account_id = ? ORDER BY position", (account_id,))
        state["messages"] = [
            {"text": row["text"], "user": bool(row["is_user"]), "time": row["sent_at"]} for row in messages
        ]
        return {"state": state, "revision": profile["revision"]}

    def write_lists_and_chat(self, connection, account_id, state):
        self.execute(connection, "DELETE FROM list_items WHERE account_id = ?", (account_id,))
        self.execute(connection, "DELETE FROM chat_messages WHERE account_id = ?", (account_id,))
        self.insert_many(connection,
            "INSERT INTO list_items (account_id, group_name, id, name, done, position) VALUES (?, ?, ?, ?, ?, ?)",
            [(account_id, group, row.id, row.name, int(row.done), position)
             for group in ("tasks", "shopping") for position, row in enumerate(getattr(state, group))])
        self.insert_many(connection,
            "INSERT INTO chat_messages (account_id, position, text, is_user, sent_at) VALUES (?, ?, ?, ?, ?)",
            [(account_id, position, row.text, int(row.user), row.time)
             for position, row in enumerate(state.messages)])
