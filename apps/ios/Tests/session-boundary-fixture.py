"""Synthetic identity-expiry responses; never opens a product workspace."""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler
from fixture_server import LoopbackHTTPServer

USER = "12345678-1234-4234-8234-123456789012"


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
        token = self.headers.get("Authorization", "").removeprefix("Bearer ")
        if self.path == "/api/v1/config":
            return self.reply(200, {"auth": {"mode": "server", "providers": {"email": True}}, "capabilities": {"ai": False, "voice": False, "sync": True}})
        if self.path == "/api/v1/auth/session":
            if token in ("synthetic-slow-valid", "synthetic-slow-drift"):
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
        if self.path.startswith("/api/v1/records"):
            return self.reply(200, {"records": [], "total": 0, "next_cursor": None, "expected_user": self.headers.get("X-Tormie-User-ID")})
        if self.path.startswith("/api/v1/messages"):
            return self.reply(200, {"messages": [], "next_cursor": None})
        if self.path.startswith("/api/v1/sync"):
            return self.reply(200, {"changes": [], "cursor": "0", "has_more": False})
        return self.reply(200, {})

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path == "/api/v1/auth/email/login":
            return self.reply(200, {"user": {"id": USER, "email": "synthetic@example.test", "providers": ["email"]}, "access_token": "synthetic-relogin"})
        return self.reply(200, {})


server = LoopbackHTTPServer(("127.0.0.1", 0), Handler)
with open(sys.argv[1], "w") as output:
    output.write(str(server.server_port))
server.serve_forever()
