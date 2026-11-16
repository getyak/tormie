import importlib.util
import json
import socket
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib import error, request

from fixture_server import LoopbackHTTPServer

spec = importlib.util.spec_from_file_location(
    "session_boundary_fixture", Path(__file__).with_name("session-boundary-fixture.py"))
boundary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(boundary)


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


class ProofGateTests(unittest.TestCase):
    def setUp(self):
        with boundary.GATES_LOCK:
            boundary.GATES.clear()
        self.server = LoopbackHTTPServer(("127.0.0.1", 0), boundary.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = "http://127.0.0.1:" + str(self.server.server_port)
        self.opener = request.build_opener(request.ProxyHandler({}))

    def tearDown(self):
        self.release_all()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def release_all(self):
        with boundary.GATES_LOCK:
            for gate in boundary.GATES.values():
                gate.released.set()

    def send(self, path, body=None, token=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        data = json.dumps(body).encode() if body is not None else None
        query = request.Request(self.origin + path, data=data, headers=headers)
        try:
            with self.opener.open(query, timeout=3) as response:
                return response.status, json.load(response)
        except error.HTTPError as response:
            return response.code, json.load(response)

    def test_proof_waits_for_current_round_and_rejects_stale_release(self):
        for token in sorted(boundary.GATED_TOKENS):
            path = "/__test__/proof-gates/" + token
            previous = None
            for _ in range(2):
                status, gate = self.send(path, {"action": "reset"})
                self.assertEqual(status, 200)
                self.assertNotEqual(gate["round_id"], previous)
                with ThreadPoolExecutor(max_workers=1) as pool:
                    pending = pool.submit(self.send, "/api/v1/auth/session", token=token)
                    try:
                        deadline = time.monotonic() + 2
                        while not gate["entered"] and time.monotonic() < deadline:
                            _, gate = self.send(path)
                            time.sleep(0.01)
                        self.assertTrue(gate["entered"])
                        self.assertFalse(gate["released"])
                        self.assertFalse(gate["completed"])
                        self.assertFalse(pending.done())
                        self.assertEqual(self.send(path, {"action": "reset"})[0], 409)
                        self.assertEqual(self.send(path, {
                            "action": "release", "round_id": previous or "wrong-round"})[0], 409)
                        self.assertFalse(pending.done())
                        self.assertFalse(self.send(path)[1]["released"])
                        self.assertEqual(self.send(path, {
                            "action": "release", "round_id": gate["round_id"]})[0], 200)
                        status, result = pending.result(timeout=3)
                        self.assertEqual(status, 503 if token == "synthetic-service-restart" else 200)
                        if status == 200:
                            self.assertEqual(result["user"]["email"],
                                             "owner@example.test" if token == "synthetic-slow-drift"
                                             else "synthetic@example.test")
                        self.assertTrue(self.send(path)[1]["completed"])
                    finally:
                        self.release_all()
                previous = gate["round_id"]

    def test_gate_controls_validate_scope_and_body(self):
        self.assertEqual(self.send("/__test__/proof-gates/unknown", {"action": "reset"})[0], 404)
        path = "/__test__/proof-gates/synthetic-slow-valid"
        self.assertEqual(self.send(path)[0], 404)
        self.assertEqual(self.send(path, [])[0], 400)
        self.assertEqual(self.send(path, {"action": "release", "round_id": "unknown"})[0], 409)


if __name__ == "__main__":
    unittest.main()
