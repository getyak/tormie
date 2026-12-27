#!/usr/bin/env python3
"""Synthetic-only HTTP boundary fixture for the native REST client."""
import hashlib
import json
import sys
import time
from threading import Event
import uuid
from http.server import BaseHTTPRequestHandler
from fixture_server import LoopbackHTTPServer
from urllib.parse import urlsplit, parse_qs

USER = "12345678-1234-4234-8234-123456789012"
RECORD = {"id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "user_id": USER, "text": "  Original words\n", "kind": "text", "captured_at": "2026-10-30T01:02:03.000Z", "created_at": "2026-10-30T01:02:03.000Z", "updated_at": "2026-10-30T01:02:03.000Z", "version": 2, "tags": [], "assets": [], "meta": {"schema_version": 1, "source_hash": "synthetic-source-fingerprint", "source": "flomo", "source_id": "synthetic-flomo-1", "original_html": "<p>Synthetic</p>"}}
PHOTO_RECORD = dict(RECORD, id="aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                    assets=[{"id": "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "mime_type": "image/png"}])
MESSAGE = {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "conversation_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "role": "assistant", "text": "Synthetic reply.", "sources": [{"record_id": RECORD["id"], "version": 2, "quote": RECORD["text"]}], "created_at": "2026-10-30T01:03:03Z", "status": "complete"}
PLACE = {"id": "synthetic-area", "label": "Test district", "detail": "Test city", "aliases": [],
         "latitude": 2.0, "longitude": 102.0, "precision": "area", "category": "area"}
PLACE_NOTE = {"id": RECORD["id"], "title": RECORD["text"].strip(), "kind": RECORD["kind"],
              "captured_at": RECORD["captured_at"]}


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
        parsed = urlsplit(self.path)
        path = parsed.path
        if self.headers.get("Authorization") == "Bearer synthetic-cold-disconnect":
            self.close_connection = True
            return
        if self.headers.get("Authorization") == "Bearer synthetic-cold-busy":
            return self.reply(503, {"error": "temporarily_unavailable"})
        if self.headers.get("Authorization") in ["Bearer synthetic-agent-sync", "Bearer synthetic-agent-sync-legacy"]:
            legacy = self.headers.get("Authorization").endswith("legacy")
            primary = dict(MESSAGE, id="primary-chat", conversation_id="primary-conversation", text="Synthetic primary reply.")
            foreign = dict(MESSAGE, id="custom-agent-reply", conversation_id="custom-conversation", text="Synthetic other-agent task reply.")
            if path == "/api/v1/messages":
                return self.reply(200, {"messages": [], "next_cursor": None} if legacy else {
                    "conversation_id": "primary-conversation", "messages": [primary], "next_cursor": None})
            if path == "/api/v1/sync":
                cursor = parse_qs(parsed.query).get("cursor", ["0"])[0]
                return self.reply(200, {"changes": [] if cursor != "0" else [
                    {"seq": 1, "entity": "message", "id": foreign["id"], "operation": "upsert", "data": foreign}],
                    "cursor": "1", "has_more": False})
        if path.startswith("/api/v1/transport/"):
            # Only this route uses keep-alive. Existing preview fixtures retain
            # their deliberate HTTP/1.0 EOF framing.
            self.protocol_version = "HTTP/1.1"
            self.close_connection = False
            if path.endswith("slow"):
                time.sleep(0.3)
            data = json.dumps({"connection": self.client_address[1],
                "authorization": self.headers.get("Authorization", ""),
                "owner": self.headers.get("X-Tormie-User-ID", ""),
                "cookie": self.headers.get("Cookie", "")}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Set-Cookie", "tormie_session=synthetic-cookie-must-not-replay; Path=/")
            self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        self.protocol_version = "HTTP/1.0"
        self.close_connection = True
        if path == "/api/v1/config":
            return self.reply(200, {"auth": {"mode": "server", "providers": {"email": True, "google": False, "apple": False}}, "capabilities": {"ai": False, "voice": False, "sync": True, "note_places": True}})
        if path == "/api/v1/sync" and self.headers.get("Authorization") == "Bearer synthetic-ordering":
            a = dict(RECORD, id="synthetic-deleted", text="Synthetic removed original.", version=1)
            b = dict(RECORD, id="synthetic-recreated", text="Synthetic later original.", version=2)
            changes = [
                {"seq": 1, "entity": "record", "id": a["id"], "operation": "upsert", "data": a},
                {"seq": 2, "entity": "record", "id": a["id"], "operation": "delete", "data": None},
                {"seq": 3, "entity": "record", "id": b["id"], "operation": "upsert", "data": dict(b, version=1)},
                {"seq": 4, "entity": "record", "id": b["id"], "operation": "delete", "data": None},
                {"seq": 5, "entity": "record", "id": b["id"], "operation": "upsert", "data": b},
            ]
            return self.reply(200, {"changes": changes, "cursor": "5", "has_more": False})
        if path == "/api/v1/sync" and self.headers.get("Authorization") == "Bearer synthetic-backlog":
            cursor = int(parse_qs(parsed.query).get("cursor", ["0"])[0])
            end = min(4516, cursor + 37)
            changes = []
            for seq in range(cursor + 1, end + 1):
                record = dict(RECORD, id=f"00000000-0000-4000-8000-{seq:012d}", version=1,
                    text="Synthetic fresh note after the historical backlog." if seq == 4516 else f"Synthetic historical event {seq}.")
                changes.append({"seq": seq, "entity": "record", "id": record["id"], "operation": "upsert", "data": record})
            return self.reply(200, {"changes": changes, "cursor": str(end), "has_more": end < 4516})
        if self.headers.get("Authorization") == "Bearer synthetic-read-wobble":
            if not hasattr(self.server, "read_counts"):
                self.server.read_counts = {}
            counts = self.server.read_counts
            if path == "/api/v1/read-counts":
                return self.reply(200, counts)
            counts[path] = counts.get(path, 0) + 1
            if path == "/api/v1/auth/session":
                return self.reply(200, {"user": {"id": USER, "email": "synthetic@example.test", "providers": ["email"]}})
            if path == "/api/v1/records":
                query = parse_qs(parsed.query).get("q", [""])[0]
                if query == "pull-failure":
                    return self.reply(503, {"error": {"code": "unavailable", "message": "Synthetic note outage."}})
                if query == "pull-reply":
                    summary = {"record_id": RECORD["id"], "count": 2, "latest_message_id": MESSAGE["id"]}
                    return self.reply(200, {"records": [RECORD], "total": 3, "reply_summaries": [summary]})
                if query in ("pull-stale", "pull-new"):
                    if query == "pull-stale":
                        time.sleep(0.15)
                    note = dict(RECORD, id="eeeeeeee-aaaa-4aaa-8aaa-aaaaaaaaaaaa", text=query)
                    return self.reply(200, {"records": [note], "total": 3, "next_cursor": None})
                return self.reply(200, {"records": [RECORD], "total": 1, "next_cursor": None})
            if path == "/api/v1/messages":
                if not getattr(self.server, "read_wobble_started", False):
                    self.server.read_wobble_started = True
                    return self.reply(503, {"error": {"code": "unavailable", "message": "Synthetic chat outage."}})
                return self.reply(200, {"messages": [MESSAGE], "next_cursor": None})
            if path == "/api/v1/sync":
                newer = dict(RECORD, id="cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa", text="Synthetic note received during chat outage.")
                initial = parse_qs(parsed.query).get("cursor", ["0"])[0] == "0"
                return self.reply(200, {"changes": [
                    {"seq": 1, "entity": "record", "id": newer["id"], "operation": "upsert", "data": newer}
                ] if initial else [], "cursor": "1", "has_more": False})
            return self.reply(404, {"error": {"code": "not_found", "message": "Fixture route unavailable."}})
        if self.headers.get("Authorization") != "Bearer synthetic-session":
            return self.reply(401, {"error": {"code": "unauthorized", "message": "Sign in."}})
        if path in ["/api/v1/places", "/api/v1/places/search"]:
            if self.headers.get("X-Tormie-User-ID") != USER:
                return self.reply(409, {"error": {"code": "user_context_required", "message": "Account proof required."}})
            query = parse_qs(parsed.query)
            if path == "/api/v1/places":
                if query and query != {"record_id": [RECORD["id"]]}:
                    return self.reply(422, {"error": {"code": "invalid", "message": "Unexpected Places scope."}})
                return self.reply(200, {"places": [dict(PLACE, notes=[dict(PLACE_NOTE, role="captured")])],
                                        "unlocated": [dict(PLACE_NOTE, id=PHOTO_RECORD["id"])] if not query else []})
            if query == {"record_id": [RECORD["id"]]}:
                return self.reply(200, {"places": [dict(PLACE, selection_token="synthetic-selection")],
                                        "discovery_available": True})
            if query == {"q": ["Test alias"], "saved": ["1"]}:
                return self.reply(200, {"places": [dict(PLACE, selection_token="synthetic-selection")],
                                        "discovery_available": True})
            if query == {"q": ["Test + 市 & Park"], "discover": ["1"]}:
                return self.reply(200, {"places": [dict(PLACE, precision="place", selection_token="synthetic-selection")],
                                        "discovery_available": True, "discovery_unavailable": True})
            return self.reply(422, {"error": {"code": "invalid", "message": "Unexpected place search."}})
        if path == "/api/v1/preview-guard-status":
            return self.reply(200, {"closed": getattr(self.server, "preview_guard_closed", False)})
        if path == "/api/v1/assets/preview-guard/preview":
            self.send_response(200)
            self.send_header("Content-Type", "image/webp")
            self.send_header("Content-Length", "1000000")
            self.send_header("X-Content-SHA256", "invalid")
            self.end_headers()
            self.wfile.write(b"x")
            self.wfile.flush()
            self.connection.settimeout(3)
            try:
                self.server.preview_guard_closed = self.connection.recv(1) == b""
            except (OSError, TimeoutError):
                self.server.preview_guard_closed = False
            return
        if path.endswith("/preview"):
            if "rendition-fallback" in path:
                return self.reply(404, {"error": {"code": "not_found"}})
            data = b"synthetic-image-rendition"
            self.send_response(200)
            self.send_header("Content-Type", "image/webp")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-SHA256", __import__("hashlib").sha256(data).hexdigest())
            self.end_headers()
            self.wfile.write(data)
            return
        if path.startswith("/api/v1/assets/preview-"):
            preview = path.rsplit("/", 1)[-1]
            if preview == "preview-cancel-status":
                return self.reply(200, {
                    "started": getattr(self.server, "preview_cancel_started", False),
                    "closed": getattr(self.server, "preview_cancel_closed", False),
                })
            if self.headers.get("Accept") != "image/*" or self.headers.get("Accept-Encoding") != "identity":
                return self.reply(422, {"error": {"code": "invalid", "message": "Preview request headers are missing."}})
            if preview == "preview-redirect":
                self.send_response(302)
                self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/api/v1/assets/preview-ok")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/plain" if preview == "preview-wrong-type" else "image/jpeg")
            if preview == "preview-declared-large":
                self.send_header("Content-Length", str(8 * 1024 * 1024 + 1))
                self.end_headers()
                self.wfile.write(bytes(64 * 1024))  # Allow URLSession's initial response buffering.
                self.wfile.flush()
                # Keep the response open without sending the rest of its body.
                # A bounded reader must reject the header and close immediately.
                self.connection.settimeout(3)
                try:
                    self.connection.recv(1)
                except (OSError, TimeoutError):
                    pass
                return
            if preview == "preview-stream-large":
                self.end_headers()  # HTTP/1.0 EOF framing deliberately omits Content-Length.
                try:
                    block = bytes(64 * 1024)
                    for _ in range(129):  # 8 MiB + 64 KiB, allocated one block at a time.
                        self.wfile.write(block)
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return
            if preview == "preview-cancel":
                self.end_headers()
                self.wfile.write(bytes(64 * 1024))
                self.wfile.flush()
                self.server.preview_cancel_started = True
                self.connection.settimeout(3)
                try:
                    self.server.preview_cancel_closed = self.connection.recv(1) == b""
                except (OSError, TimeoutError):
                    self.server.preview_cancel_closed = False
                return
            data = b"synthetic-image-preview"
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if path == "/api/v1/auth/session":
            return self.reply(200, {"user": {"id": USER, "email": "synthetic@example.test", "providers": ["email"]}, "session": {"expires_at": "2027-01-01T00:00:00Z"}})
        if path == "/api/v1/records/11111111-1111-4111-8111-111111111111":
            time.sleep(0.15)  # Synthetic race fixture only; no production timing change.
            return self.reply(200, {"record": dict(RECORD,
                id="11111111-1111-4111-8111-111111111111", text="Synthetic delayed original"), "versions": []})
        if path == "/api/v1/records/22222222-2222-4222-8222-222222222222":
            return self.reply(200, {"record": dict(RECORD,
                id="22222222-2222-4222-8222-222222222222", text="Synthetic latest original"), "versions": []})
        if path.startswith("/api/v1/records/"):
            return self.reply(200, {"record": RECORD, "versions": [{"version": 1, "text": "Earlier synthetic original."}]})
        if path == "/api/v1/prefetch-release":
            self.server.page_release.set()
            return self.reply(200, {"released": 1})
        if path == "/api/v1/prefetch-stats":
            return self.reply(200, getattr(self.server, "prefetch_counts", {}))
        if path == "/api/v1/records":
            query = parse_qs(parsed.query)
            cursor = query.get("cursor", [""])[0]
            if cursor in ["prefetch-success", "prefetch-failure", "prefetch-slow", "prefetch-return", "prefetch-late"]:
                if not hasattr(self.server, "prefetch_counts"):
                    self.server.prefetch_counts = {}
                counts = self.server.prefetch_counts
                counts[cursor] = counts.get(cursor, 0) + 1
                if cursor == "prefetch-late" and counts[cursor] == 1:
                    if not self.server.page_release.wait(timeout=10):
                        return self.reply(500, {"error": {"code": "timeout", "message": "Fixture was not released."}})
                    return self.reply(503, {"error": {"code": "offline", "message": "Synthetic late page failure."}})
                if cursor == "prefetch-slow":
                    time.sleep(0.2)
                if cursor in ["prefetch-failure", "prefetch-return"] and counts[cursor] == 1:
                    return self.reply(503, {"error": {"code": "unavailable", "message": "Synthetic page unavailable."}})
                if query.get("limit") != ["30"]:
                    return self.reply(422, {"error": {"code": "invalid", "message": "Expected thirty records."}})
                records = [dict(RECORD, id=f"prefetch-{i}", text=f"Synthetic prefetched {i}") for i in range(60, 90)]
                try:
                    return self.reply(200, {"records": records, "total": 120, "next_cursor": "prefetch-done"})
                except (BrokenPipeError, ConnectionResetError):
                    # Only this delayed synthetic route deliberately exercises
                    # a client that cancels before the response is written.
                    if cursor != "prefetch-slow":
                        raise
                    return
            if query.get("q") == ["synthetic-page-size"]:
                return self.reply(200, {"records": [dict(RECORD, text=query.get("limit", ["missing"])[0])], "total": 61, "next_cursor": None})
            if query.get("q") == ["空 白 & ?"] and query.get("cursor") == ["next+cursor"]:
                return self.reply(200, {"records": [RECORD], "total": 61, "next_cursor": None})
            return self.reply(200, {"records": [RECORD], "total": 61, "next_cursor": "next+cursor"})
        if path == "/api/v1/messages":
            return self.reply(200, {"messages": [MESSAGE], "next_cursor": "older"})
        if path == "/api/v1/runs/synthetic-run":
            return self.reply(200, {"run": {"id": "synthetic-run", "status": "running", "partial_text": "A partial synthetic reply", "message_id": None, "error": None}})
        if path == "/api/v1/sync":
            return self.reply(200, {"changes": [{"seq": 1, "entity": "record", "id": RECORD["id"], "operation": "upsert", "data": RECORD}], "cursor": "1", "has_more": False})
        return self.reply(404, {"error": {"code": "not_found", "message": "Not found."}})
    def do_PUT(self):
        if self.path != f"/api/v1/records/{RECORD['id']}/places":
            return self.reply(404, {"error": {"code": "not_found", "message": "Fixture route unavailable."}})
        if self.headers.get("Authorization") != "Bearer synthetic-session" or self.headers.get("X-Tormie-User-ID") != USER:
            return self.reply(401, {"error": {"code": "unauthorized", "message": "Account proof required."}})
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        if body == {"role": "mentioned", "selection_token": "synthetic-selection"}:
            return self.reply(200, {"places": [dict(PLACE, notes=[dict(PLACE_NOTE, role="mentioned")])], "unlocated": []})
        if body == {"role": "mentioned", "selection_token": None}:
            return self.reply(200, {"places": [], "unlocated": [PLACE_NOTE]})
        return self.reply(422, {"error": {"code": "invalid", "message": "Unexpected place selection."}})

    def do_PATCH(self):
        value = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")
        record = PHOTO_RECORD if urlsplit(self.path).path == "/api/v1/records/" + PHOTO_RECORD["id"] else RECORD
        version = record["version"] + int("append_asset_ids" in value)
        if value.get("expected_version") != version:
            return self.reply(409, {"error": {"code": "version_conflict", "message": "This record changed. Your draft is unchanged."}})
        if "append_asset_ids" in value:
            asset = getattr(self.server, "synthetic_edit_asset", None)
            expected_key = "33333333-3333-4333-8333-333333333333"
            if (record is not PHOTO_RECORD or not asset or value["append_asset_ids"] != [asset["id"]]
                    or self.headers.get("Idempotency-Key", "").lower() != expected_key):
                return self.reply(422, {"error": {"message": "Incorrect revision attachment or retry identity."}})
            record = dict(record, assets=[*record["assets"], asset])
        return self.reply(200, {"record": dict(record, text=value["text"], version=version+1)})
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        path = urlsplit(self.path).path
        if self.headers.get("Authorization") == "Bearer synthetic-cold-disconnect":
            self.close_connection = True
            return
        if self.headers.get("Authorization") == "Bearer synthetic-cold-busy":
            return self.reply(503, {"error": "temporarily_unavailable"})
        if self.headers.get("Authorization") == "Bearer synthetic-photo-staging":
            return self.photo_note(path, body)
        if path == "/api/v1/assets" and self.headers.get("X-Filename") == "synthetic-edit-attachment.png":
            digest = hashlib.sha256(body).hexdigest()
            if digest != self.headers.get("X-Content-SHA256") or not self.headers.get("Idempotency-Key"):
                return self.reply(422, {"error": {"message": "Incorrect original checksum or upload identity."}})
            self.server.synthetic_edit_asset = {"id": "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "mime_type": "image/png", "sha256": digest, "filename": "synthetic-edit-attachment.png", "size_bytes": len(body)}
            return self.reply(201, {"asset": self.server.synthetic_edit_asset})
        value = json.loads(body or b"{}")
        if path == "/api/v1/auth/email/login":
            if value.get("password") != " pass " or value.get("client") != "native":
                return self.reply(422, {"error": {"code": "invalid", "message": "Password or native client was changed."}})
            return self.reply(200, {"user": {"id": USER, "email": "synthetic@example.test", "providers": ["email"]}, "access_token": "synthetic-session", "session": {"expires_at": "2027-01-01T00:00:00Z"}})
        if path == "/api/v1/records":
            if self.headers.get("Idempotency-Key", "").lower() != value.get("id", "missing").lower() or value.get("text") != RECORD["text"] or value.get("meta", {}).get("source") != "ios":
                return self.reply(422, {"error": {"code": "invalid", "message": "Original text, source, or retry identity is missing."}})
            meta = value.get("meta", {})
            expected_layer = "derived_transcript" if meta.get("transcript") else "original_text"
            if meta.get("text_layer") != expected_layer:
                return self.reply(422, {"error": {"code": "invalid_text_layer", "message": "Record body needs an explicit provenance layer."}})
            if expected_layer == "derived_transcript":
                if meta["transcript"].get("derived") is not True or meta["transcript"].get("original_asset_id") != value.get("assets", [{}])[0].get("id"):
                    return self.reply(422, {"error": {"code": "invalid_transcript", "message": "Derived transcript must retain its original audio asset."}})
            return self.reply(200, {"record": dict(RECORD, id=value["id"], meta=meta, assets=value.get("assets", []), kind=value.get("kind", "text")), "feedback": {"status": "not_requested", "text": None}})
        if path == "/api/v1/messages":
            refs = value.get("sources", [])
            if refs != MESSAGE["sources"] or value.get("request_ai") is not False or self.headers.get("Idempotency-Key", "").lower() != value.get("id", "missing").lower():
                return self.reply(422, {"error": {"code": "invalid", "message": "Exact source snapshot or AI choice changed."}})
            return self.reply(200, {"message": dict(MESSAGE, id=value["id"], role="user", text=value.get("text", "")), "run": {"id": "run-1", "status": "not_requested"}})
        return self.reply(404, {"error": {"code": "not_found", "message": "Not found."}})

    def photo_note(self, path, body):
        if not hasattr(self.server, "photo_uploads"):
            self.server.photo_uploads = {}
            self.server.photo_assets = {}
        if path == "/api/v1/assets":
            filename = self.headers.get("X-Filename")
            checksum = hashlib.sha256(body).hexdigest()
            key = self.headers.get("Idempotency-Key")
            if not key or checksum != self.headers.get("X-Content-SHA256"):
                return self.reply(422, {"error": {"message": "Synthetic photo lost its checksum or stable identity."}})
            attempts = self.server.photo_uploads
            attempts[filename] = attempts.get(filename, 0) + 1
            if filename == "synthetic-last.png" and attempts[filename] == 1:
                return self.reply(503, {"error": {"message": "Synthetic outage during third photo upload."}})
            asset = self.server.photo_assets.setdefault(key, {"id": str(uuid.uuid4()), "filename": filename,
                "sha256": checksum, "mime_type": self.headers.get("Content-Type"), "size_bytes": len(body)})
            return self.reply(201, {"asset": asset})
        if path == "/api/v1/records":
            value = json.loads(body)
            assets = value.get("assets", [])
            filenames = [asset.get("filename") for asset in assets]
            expected = ["synthetic-first.png", "synthetic-middle.png", "synthetic-last.png"]
            if (filenames != expected or self.server.photo_uploads != dict(zip(expected, [1, 1, 2]))
                    or value.get("text") != "  Synthetic photo note\n"
                    or self.headers.get("Idempotency-Key", "").lower() != value.get("id", "missing")):
                return self.reply(422, {"error": {"message": "Synthetic photo note order, uploads or identity changed."}})
            record = dict(RECORD, id=value["id"], text=value["text"], kind="image", version=1,
                          assets=assets, meta=value["meta"])
            return self.reply(201, {"record": record})
        return self.reply(404, {"error": {"message": "Synthetic photo route unavailable."}})
print("Native HTTP fixture: imports ready; binding loopback.", file=sys.stderr, flush=True)
server = LoopbackHTTPServer(("127.0.0.1", 0), Handler)
server.page_release = Event()
with open(sys.argv[1], "w") as handle:
    handle.write(str(server.server_port))
print("Native HTTP fixture: ready.", file=sys.stderr, flush=True)
server.serve_forever()
