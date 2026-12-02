"""Disposable HTTP scheduling fixture; contains synthetic metadata only."""
import json
import socketserver
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

lock = threading.Lock()
state = {"mode": "normal", "reads": 0, "entered": False, "mutations": 0}
release = threading.Event()


def connection(name, identifier="10000000-0000-4000-8000-000000000001"):
    return {"id": identifier, "name": name, "url": "https://synthetic.invalid/mcp",
            "status": "connected", "auth_type": "none", "tools": [
                {"name": "echo", "inputSchema": {"type": "object", "properties": {}}}]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, value, status=200):
        body = json.dumps(value).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path == "/api/v1/__fixture_mode":
            with lock:
                release.clear()
                state.update(mode=body["mode"], reads=0, entered=False, mutations=0)
            return self.respond({})
        if self.path == "/api/v1/__fixture_release":
            release.set()
            return self.respond({})
        with lock:
            state["mutations"] += 1
        if self.path == "/api/v1/connections":
            return self.respond({"connection": connection("Synthetic newly connected", "10000000-0000-4000-8000-000000000002")})
        self.respond({"error": {"code": "not_found", "message": "Synthetic route not found"}}, 404)

    def do_DELETE(self):
        with lock:
            state["mutations"] += 1
        self.respond({})

    def do_PUT(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        with lock:
            state["mutations"] += 1
        self.respond({"connection": connection("Synthetic changed policy")})

    def do_GET(self):
        if self.path == "/api/v1/__fixture_state":
            with lock:
                value = {"entered": state["entered"], "reads": state["reads"], "mutations": state["mutations"]}
            return self.respond(value)
        if self.path in ("/api/v1/connection-catalog", "/api/v1/agents/tormie/connection-presets"):
            with lock:
                failed = state["mode"] == "catalog_error"
            if failed:
                return self.respond({"error": {"code": "synthetic_catalog_error", "message": "Synthetic catalog unavailable"}}, 503)
            return self.respond({"presets": [{"id": "notion", "name": "Notion", "description": "Synthetic catalog entry", "auth_type": "oauth", "available": True}]})
        if self.path == "/api/v1/connections":
            if self.headers.get("Authorization") == "Bearer tms_synthetic-peer":
                return self.respond({"connections": [connection("Synthetic peer")]})
            with lock:
                state["reads"] += 1
                mode = state["mode"]
                held = state["mode"] == "hold_first" and state["reads"] == 1
                if held:
                    state["entered"] = True
            if mode == "connections_error":
                return self.respond({"error": {"code": "synthetic_connections_error", "message": "Synthetic connections unavailable"}}, 503)
            if mode == "empty":
                return self.respond({"connections": []})
            if held:
                if not release.wait(10):
                    return self.respond({"error": {"message": "Synthetic barrier expired"}}, 500)
                return self.respond({"connections": [connection("Synthetic obsolete snapshot")]})
            return self.respond({"connections": [connection("Synthetic current snapshot")]})
        self.respond({"error": {"message": "Synthetic route not found"}}, 404)


class LoopbackServer(ThreadingHTTPServer):
    def server_bind(self):
        # HTTPServer looks up the bound address even for local test traffic.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address


server = LoopbackServer(("127.0.0.1", 0), Handler)
Path(sys.argv[1]).write_text(str(server.server_address[1]))
server.serve_forever()
