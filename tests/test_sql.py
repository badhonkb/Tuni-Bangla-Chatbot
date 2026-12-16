"""Run against temporary SQLite or a dedicated PostgreSQL test database."""

from pathlib import Path
from tempfile import TemporaryDirectory
import os
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from database import Database
from server import create_app


class TuniTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "tuni.sqlite3"
        self.url = os.environ.get("TUNI_TEST_DATABASE_URL", "")
        self.app = create_app(self.path, self.url)
        self.email = f"{uuid4().hex}@example.test"
        self.password = "test-password-42"
        self.credentials = {"email": self.email, "password": self.password}

    def signup(self, client, **fields):
        return client.post("/api/accounts", json={"name": "নতুন ব্যবহারকারী", **self.credentials, **fields})

    def test_accounts_and_sql_data_persist_and_are_private(self):
        with TestClient(self.app) as first, TestClient(self.app) as second:
            self.assertEqual(first.get("/api/session").status_code, 401)
            self.assertEqual(first.get("/data/tuni.sqlite3").status_code, 404)
            signup = self.signup(first)
            self.assertEqual(signup.status_code, 201)
            self.assertIn("httponly", signup.headers["set-cookie"].lower())
            info = signup.json()
            self.assertEqual(info["account"]["email"], self.email)
            self.assertEqual(info["state"]["shopping"], [])
            self.assertEqual(self.signup(second, email=self.email.upper()).status_code, 409)
            self.assertEqual(self.signup(second, email="second." + self.email).status_code, 201)

            state = info["state"]
            state.update(name="টুনি টেস্ট", hideDone=True, theme="night",
                         shopping=[{"id":str(uuid4()),"name":"কমলা","done":True}],
                         tasks=[{"id":str(uuid4()),"name":"বই পড়া","done":False}],
                         messages=[{"text":"কমলা যোগ করো","user":True,"time":1_781_000_000_000}])
            update = {"accountId":info["account"]["id"], "state":state, "revision":0}
            self.assertEqual(first.put("/api/state", json=update).json(), {"revision":1})
            self.assertEqual(second.put("/api/state", json=update).status_code, 401)
            self.assertEqual(second.get("/api/session").json()["state"]["shopping"], [])
            self.assertEqual(first.delete("/api/session").status_code, 204)
            self.assertEqual(first.get("/api/session").status_code, 401)

        store = Database(self.path, self.url)
        with store.connect() as db:
            row = store.execute(db, "SELECT salt, password_hash FROM accounts WHERE email = ?", (self.email,)).fetchone()
            self.assertEqual(len(row["salt"]), 16)
            self.assertNotEqual(row["password_hash"], self.password.encode())

        with TestClient(create_app(self.path, self.url)) as reopened:
            result = reopened.post("/api/session", json=self.credentials)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.json()["state"], state)
            self.assertEqual(result.json()["revision"], 1)

    def test_import_and_stale_updates(self):
        restored = {"name":"পুরোনো নাম","shopping":[{"id":str(uuid4()),"name":"দুধ","done":False}]}
        with TestClient(self.app) as first, TestClient(self.app) as other:
            self.assertEqual(self.signup(first, password="abc").status_code, 422)
            rejected = first.post("/api/accounts", json={"name":"পরীক্ষা", **self.credentials},
                                  headers={"Origin":"https://other.example"})
            self.assertEqual(rejected.status_code, 403)
            created = self.signup(first, restore=restored).json()
            self.assertEqual(created["state"]["shopping"], restored["shopping"])
            original = other.post("/api/session", json=self.credentials).json()
            state = created["state"]
            state["shopping"] = []
            first_save = first.put("/api/state", json={"accountId":created["account"]["id"],"state":state,"revision":0})
            self.assertEqual(first_save.status_code, 200)
            stale = other.put("/api/state", json={"accountId":original["account"]["id"],"state":original["state"],"revision":0})
            self.assertEqual(stale.status_code, 409)
            self.assertEqual(other.get("/api/session").json()["state"]["shopping"], [])


if __name__ == "__main__":
    unittest.main()
