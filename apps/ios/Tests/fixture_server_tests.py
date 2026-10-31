import socket
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from fixture_server import LoopbackHTTPServer


class FixtureServerTests(unittest.TestCase):
    def test_default_http_server_resolves_a_literal_loopback_address(self):
        with patch.object(socket, "getfqdn", side_effect=RuntimeError("DNS was called")) as lookup:
            with self.assertRaisesRegex(RuntimeError, "DNS was called"):
                ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler)
            lookup.assert_called_once_with("127.0.0.1")

    def test_fixture_binds_without_name_resolution(self):
        with patch.object(socket, "getfqdn", side_effect=AssertionError("DNS must not run")) as lookup:
            with LoopbackHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler) as server:
                self.assertEqual(server.server_address[0], "127.0.0.1")
                self.assertGreater(server.server_port, 0)
                self.assertEqual(server.server_name, "localhost")
            lookup.assert_not_called()

    def test_fixture_rejects_nonloopback_binding(self):
        with self.assertRaisesRegex(ValueError, "loopback"):
            LoopbackHTTPServer(("0.0.0.0", 0), BaseHTTPRequestHandler)


if __name__ == "__main__":
    unittest.main()
