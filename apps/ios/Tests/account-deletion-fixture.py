"""Hold a synthetic account deletion until its client switches owners."""

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler

from fixture_server import LoopbackHTTPServer


deletion_started = threading.Event()
release_deletion = threading.Event()
DELETE_USER = "09198b24-ceee-4948-9595-0644f94bafc0"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/deletion-started":
            return self.reply(404, {})
        self.reply(200 if deletion_started.is_set() else 409, {})

    def do_POST(self):
        if self.path != "/release-deletion" or not deletion_started.is_set():
            return self.reply(409, {})
        release_deletion.set()
        self.reply(200, {})

    def do_DELETE(self):
        if (
            self.path != "/api/v1/auth/account"
            or self.headers.get("Authorization") != "Bearer synthetic-deleting"
            or self.headers.get("X-Tormie-User-ID") != DELETE_USER
        ):
            return self.reply(403, {})
        self.connection.settimeout(2)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 256:
                return self.reply(400, {})
            body = json.loads(self.rfile.read(length))
        except (ValueError, TimeoutError):
            return self.reply(400, {})
        if body != {"confirmation": "DELETE"}:
            return self.reply(400, {})
        deletion_started.set()
        if not release_deletion.wait(15):
            return self.reply(504, {})
        self.reply(200, {"deleted": True})


if __name__ == "__main__":
    server = LoopbackHTTPServer(("127.0.0.1", 0), Handler)
    with open(sys.argv[1], "w") as output:
        output.write(str(server.server_port))
    server.serve_forever()
