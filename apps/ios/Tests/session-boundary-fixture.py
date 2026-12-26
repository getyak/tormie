"""Synthetic identity-expiry responses; never opens a product workspace."""
import hashlib
import json
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler
from fixture_server import LoopbackHTTPServer

USER = "12345678-1234-4234-8234-123456789012"
GATED_TOKENS = {"synthetic-slow-valid", "synthetic-service-restart", "synthetic-slow-drift", "synthetic-notes-startup"}
GATES = {}
GATES_LOCK = threading.Lock()
QUEUE = {"edits": 0, "uploads": 0, "creates": 0, "rejected": 0, "wrong_owner": 0}
QUEUE_ASSET_ID = "22af4552-e363-408d-91dc-9791165bb045"
QUEUE_ORIGINAL = b"Synthetic owner audio, preserved before session expiry."


class ProofGate:
    def __init__(self):
        self.round_id = uuid.uuid4().hex
        self.entered = threading.Event()
        self.released = threading.Event()
        self.completed = threading.Event()
        self.privacy_entered = threading.Event()
        self.privacy_released = threading.Event()
        self.records_entered = threading.Event()

    def snapshot(self):
        return {"round_id": self.round_id, "entered": self.entered.is_set(),
                "released": self.released.is_set(), "completed": self.completed.is_set(),
                "privacy_entered": self.privacy_entered.is_set(), "records_entered": self.records_entered.is_set()}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        test_path = self.path.removeprefix("/api/v1")
        if test_path == "/__test__/queue":
            with GATES_LOCK:
                return self.reply(200, QUEUE.copy())
        if test_path.startswith("/__test__/proof-gates/"):
            token = test_path.removeprefix("/__test__/proof-gates/")
            with GATES_LOCK:
                gate = GATES.get(token)
            return self.reply(200, gate.snapshot()) if gate else self.reply(404, {})
        token = self.headers.get("Authorization", "").removeprefix("Bearer ")
        if self.path == "/api/v1/config":
            return self.reply(200, {"auth": {"mode": "server", "providers": {"email": True}}, "capabilities": {"ai": False, "voice": False, "sync": True}})
        if self.path == "/api/v1/auth/session":
            with GATES_LOCK:
                gate = GATES.get(token)
            if gate:
                gate.entered.set()
                if not gate.released.wait(30):
                    gate.completed.set()
                    return self.reply(503, {"error": {"code": "fixture_gate_timeout"}})
                gate.completed.set()
            elif token in ("synthetic-slow-valid", "synthetic-slow-drift"):
                time.sleep(0.8)
            if token == "synthetic-service-restart":
                return self.reply(503, {"error": {"code": "unavailable", "message": "Synthetic service restart."}})
            if token == "synthetic-missing-user":
                return self.reply(200, {"user": None})
            email = "owner@example.test" if token in ("synthetic-email-drift", "synthetic-slow-drift") else "synthetic@example.test"
            return self.reply(200, {"user": {"id": USER, "email": email, "providers": ["email"]}, "session": {"expires_at": "2030-01-01T00:00:00.000Z"}})
        if token == "synthetic-late-401":
            time.sleep(0.25)
        if token in ("synthetic-401", "synthetic-late-401"):
            return self.reply(401, {"error": {"code": "unauthorized", "message": "Sign in again."}})
        if token.startswith("synthetic-context-"):
            code = "user_context_" + token.removeprefix("synthetic-context-")
            return self.reply(409, {"error": {"code": code, "message": "The account changed."}})
        if token == "synthetic-notes-startup":
            with GATES_LOCK:
                gate = GATES.get(token)
            if gate and self.path == "/api/v1/privacy":
                gate.privacy_entered.set()
                if not gate.privacy_released.wait(10):
                    return self.reply(503, {})
            if gate and self.path.startswith("/api/v1/records"):
                gate.records_entered.set()
        if self.path.startswith("/api/v1/records"):
            return self.reply(200, {"records": [], "total": 0, "next_cursor": None, "expected_user": self.headers.get("X-Tormie-User-ID")})
        if self.path.startswith("/api/v1/messages"):
            return self.reply(200, {"messages": [], "next_cursor": None})
        if self.path.startswith("/api/v1/sync"):
            return self.reply(200, {"changes": [], "cursor": "0", "has_more": False})
        return self.reply(200, {})

    def queue_write(self, path, body):
        token = self.headers.get("Authorization", "").removeprefix("Bearer ")
        if not token.startswith("synthetic-queue-"):
            return self.reply(200, {})
        key = self.headers.get("Idempotency-Key")
        with GATES_LOCK:
            if token == "synthetic-queue-expired":
                QUEUE["rejected"] += 1
                return self.reply(401, {"error": {"code": "unauthorized", "message": "Sign in again."}})
            if token != "synthetic-queue-current" or self.headers.get("X-Tormie-User-ID") != USER:
                QUEUE["wrong_owner"] += 1
                return self.reply(409, {})
            if not key:
                return self.reply(400, {})
            asset = {"id": QUEUE_ASSET_ID, "mime_type": "audio/mp4", "filename": "synthetic.m4a",
                     "sha256": hashlib.sha256(QUEUE_ORIGINAL).hexdigest(), "size_bytes": len(QUEUE_ORIGINAL)}
            if path == "/assets":
                if body != QUEUE_ORIGINAL or self.headers.get("X-Content-SHA256") != asset["sha256"]:
                    return self.reply(422, {})
                QUEUE["uploads"] += 1
                return self.reply(200, {"asset": asset})
            value = json.loads(body)
            if path == "/records":
                if [a["id"] for a in value.get("assets", [])] != [QUEUE_ASSET_ID]:
                    return self.reply(422, {})
                QUEUE["creates"] += 1
                return self.reply(200, {"record": {**value, "version": 1}})
            if value.get("expected_version") != 1 or value.get("text") != "Synthetic owner edit":
                return self.reply(422, {})
            QUEUE["edits"] += 1
            return self.reply(200, {"record": {"id": path.split("/")[-1], "version": 2,
                                              "kind": "text", "text": value["text"], "tags": [],
                                              "captured_at": "2026-11-01T00:00:00Z", "assets": []}})

    def do_PATCH(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        return self.queue_write(self.path.removeprefix("/api/v1"), body)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        test_path = self.path.removeprefix("/api/v1")
        if test_path in ("/assets", "/records"):
            return self.queue_write(test_path, body)
        if test_path.startswith("/__test__/proof-gates/"):
            token = test_path.removeprefix("/__test__/proof-gates/")
            if token not in GATED_TOKENS:
                return self.reply(404, {})
            try:
                command = json.loads(body)
            except (ValueError, UnicodeDecodeError):
                return self.reply(400, {})
            if not isinstance(command, dict):
                return self.reply(400, {})
            with GATES_LOCK:
                gate = GATES.get(token)
                if command.get("action") == "reset":
                    if gate and not gate.completed.is_set():
                        return self.reply(409, {})
                    gate = GATES[token] = ProofGate()
                elif (command.get("action") == "release" and gate
                      and command.get("round_id") == gate.round_id):
                    gate.released.set()
                elif (command.get("action") == "release_privacy" and token == "synthetic-notes-startup"
                      and gate and command.get("round_id") == gate.round_id):
                    gate.privacy_released.set()
                else:
                    return self.reply(409, {})
            return self.reply(200, gate.snapshot())
        if self.path == "/api/v1/auth/email/login":
            return self.reply(200, {"user": {"id": USER, "email": "synthetic@example.test", "providers": ["email"]}, "access_token": "synthetic-relogin"})
        return self.reply(200, {})


if __name__ == "__main__":
    server = LoopbackHTTPServer(("127.0.0.1", 0), Handler)
    with open(sys.argv[1], "w") as output:
        output.write(str(server.server_port))
    server.serve_forever()
