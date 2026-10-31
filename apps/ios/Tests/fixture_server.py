"""Loopback-only HTTP transport for synthetic native tests."""
from http.server import ThreadingHTTPServer
from socketserver import TCPServer


class LoopbackHTTPServer(ThreadingHTTPServer):
    def server_bind(self):
        if self.server_address[0] != "127.0.0.1":
            raise ValueError("Synthetic fixtures must bind to literal IPv4 loopback.")
        # HTTPServer.server_bind calls getfqdn even for a literal loopback IP.
        # DNS and the runner's hostname configuration must not gate readiness.
        TCPServer.server_bind(self)
        self.server_name = "localhost"
        self.server_port = self.server_address[1]
