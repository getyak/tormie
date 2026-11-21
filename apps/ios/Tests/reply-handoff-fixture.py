"""Synthetic-only reply completion split across HTTP and sync page boundaries."""
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit
from fixture_server import LoopbackHTTPServer

USER = '12345678-1234-4234-8234-123456789012'
RUN = '11111111-1111-4111-8111-111111111111'
ANSWER = '22222222-2222-4222-8222-222222222222'
CONVERSATION = '33333333-3333-4333-8333-333333333333'
REFERENCE = dict(record_id='55555555-5555-4555-8555-555555555555', version=2,
                 quote='Synthetic quoted version 2.')
NOTE_CONVERSATION = '66666666-6666-4666-8666-666666666666'
reply = dict(id=ANSWER, conversation_id=CONVERSATION, role='assistant',
             text='## Synthetic reply\n\n**Complete** and retained.', sources=[],
             created_at='2026-11-04T01:00:02Z', status='complete')
run = dict(id=RUN, status='complete', message_id=ANSWER, partial_text=reply['text'])
switch_fetch_started = False
stale_run_lookups = 0
ack_started = threading.Event()
ack_release = threading.Event()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        global switch_fetch_started, stale_run_lookups
        url = urlsplit(self.path)
        if self.headers.get('Authorization') == 'Bearer synthetic-record-feedback':
            if url.path.endswith('/record-work'):
                reads = getattr(self.server, 'feedback_work_reads', 0)
                self.server.feedback_work_reads = reads + 1
                work = dict(record_id=REFERENCE['record_id'], version=2, agent_id='tormie', kind='feedback',
                    status='running' if reads == 0 else 'complete', run_id=RUN, conversation_id=NOTE_CONVERSATION,
                    message_id=None if reads == 0 else ANSWER, updated_at='2026-11-04T01:00:02Z', text='')
                return self.reply(200, dict(work=[work]))
            if url.path.endswith('/inspection'):
                return self.reply(200, dict(message=dict(reply, conversation_id=NOTE_CONVERSATION, sources=[REFERENCE])))
        if url.path.endswith('/qa/ack-started'):
            return self.reply(200, dict(started=ack_started.is_set()))
        if url.path.endswith('/qa/release-ack'):
            ack_release.set()
            return self.reply(200, {})
        switching = self.headers.get('Authorization') == 'Bearer synthetic-account-switch'
        if url.path.endswith('/qa/switch-started'):
            return self.reply(200, dict(started=switch_fetch_started, leaked=stale_run_lookups))
        failed = self.headers.get('Authorization') == 'Bearer synthetic-failed-final-fetch'
        if url.path.endswith('/auth/session'):
            return self.reply(200, dict(user=dict(id=USER, email='synthetic@example.test')))
        if url.path.endswith('/records'):
            return self.reply(200, dict(records=[], total=0, next_cursor=None))
        if url.path.endswith('/sync'):
            if switching:
                return self.reply(200, dict(changes=[dict(seq=1, entity='run', id=RUN,
                    operation='upsert', data=run)], cursor='1', has_more=False))
            if failed:
                return self.reply(200, dict(changes=[], cursor='0', has_more=False))
            cursor = parse_qs(url.query).get('cursor', ['0'])[0]
            if cursor == '0':
                # The message event ends one page, its terminal run is on the next.
                return self.reply(200, dict(changes=[dict(seq=1, entity='message', id=ANSWER,
                    operation='upsert', data=reply)], cursor='1', has_more=True))
            return self.reply(200, dict(changes=[dict(seq=2, entity='run', id=RUN,
                operation='upsert', data=run)], cursor='2', has_more=False))
        if '/runs/' in url.path:
            if self.headers.get('Authorization') == 'Bearer synthetic-model-failed':
                return self.reply(200, dict(run=dict(id=RUN, status='failed', partial_text='',
                    error=dict(code='synthetic_incomplete', message='The synthetic model did not finish.'))))
            if switching and not url.path.endswith(RUN):
                stale_run_lookups += 1
            return self.reply(200, dict(run=run))
        if url.path.endswith('/messages'):
            if switching:
                switch_fetch_started = True
            time.sleep(0.3)
            if failed:
                return self.reply(503, dict(error=dict(message='Synthetic final-fetch failure')))
            answer = dict(reply, sources=[REFERENCE]) if self.headers.get('Authorization') == 'Bearer synthetic-reference-only-reply' else reply
            return self.reply(200, dict(messages=[answer], conversation_id=CONVERSATION, next_cursor=None))
        return self.reply(404, dict(error=dict(message='Unknown synthetic route')))

    def do_POST(self):
        value = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        if self.path.endswith('/' + REFERENCE['record_id'] + '/feedback'):
            if value.get('expected_version') != 2 or not self.headers.get('Idempotency-Key'):
                return self.reply(422, dict(error=dict(message='Feedback must bind the exact version and retry key.')))
            return self.reply(202, dict(run=dict(id=RUN, status='running')))
        if self.path.endswith('/messages'):
            if self.headers.get('Authorization') == 'Bearer synthetic-slow-ack-disk':
                ack_started.set()
                ack_release.wait(10)
            reference_only = self.headers.get('Authorization') == 'Bearer synthetic-reference-only-reply'
            if reference_only and (value.get('request_ai') is not True or value.get('text') != '' or value.get('sources') != [REFERENCE]):
                return self.reply(422, dict(error=dict(message='Expected an AI request with only the exact reference.')))
            message = dict(id=value['id'], role='user', text=value['text'], sources=[REFERENCE] if reference_only else [],
                conversation_id=CONVERSATION, created_at='2026-11-04T01:00:00Z', status='complete')
            return self.reply(200, dict(message=message, run=dict(id=RUN, status='running')))
        return self.reply(404, dict(error=dict(message='Unknown synthetic route')))


server = LoopbackHTTPServer(('127.0.0.1', 0), Handler)
with open(sys.argv[1], 'w') as port:
    port.write(str(server.server_port))
server.serve_forever()
